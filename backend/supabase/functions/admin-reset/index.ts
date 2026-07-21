// Throughline v3 admin-reset Edge Function (backend-spec-v3.md section 3;
// F11). Niko's backstop: reset any account's password without the PIN, for
// the case the navigator has lost both the password and the recovery PIN.
// Out-of-contract by design (F11: "now the only backstop, so reliable AND
// abuse-resistant"), never reachable by any client role.
//
// SCOPE / HONESTY: reasoned against 0001..0005 (check_admin_reset_rate_limit,
// record_admin_reset, both verified by the pglite suite) and reviewed with
// `tsc --noEmit`; never executed against a real Deno runtime or a live
// project. Named honestly in the build report.
//
// AUTHORIZATION (the part no database constraint can enforce, backend-
// draft.md section on record_admin_reset): this function requires a shared
// secret header, ADMIN_RESET_SHARED_SECRET, set only in this function's own
// environment and in Niko's private admin tool, never in any client bundle.
// This is NOT a substitute for the OUT-OF-BAND owner-verification step
// (Niko confirms the requester is the real navigator before invoking any of
// this, e.g. a phone call), which is procedural and cannot be a code check;
// documented here so the gap is not silently implied closed.
//
// Order: (1) shared-secret check, (2) resolve target by username,
// (3) check_admin_reset_rate_limit (SF12, a flat non-decaying cap, see the
// SQL comment for why this is NOT H8-shaped), (4) mint a fresh random
// temporary password server-side (never accepted from the request body,
// closing off a leaked-secret-picks-the-password surface), (5) Admin API
// password set + revoke every OTHER session, (6) record_admin_reset (audit
// + rate-limit bookkeeping).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, handleOptions } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ADMIN_SHARED_SECRET = Deno.env.get("ADMIN_RESET_SHARED_SECRET") ?? "";

interface AdminResetBody {
  username?: string;
}

function generateTemporaryPassword(): string {
  // 24 random bytes, base64url: well clear of the 10-12 char SF7 floor,
  // never reused across resets (a fresh mint every call, never derived from
  // anything guessable).
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, "").slice(0, 28);
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, code: "unknown" }, 405);
  }

  const presentedSecret = req.headers.get("x-admin-secret") ?? "";
  if (!ADMIN_SHARED_SECRET || presentedSecret !== ADMIN_SHARED_SECRET) {
    // Deliberately generic: do not distinguish "no secret configured" from
    // "wrong secret" in the response, same enumeration-safety posture as F9.
    return jsonResponse({ ok: false, code: "unknown" }, 403);
  }

  let body: AdminResetBody;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, code: "unknown" }, 400);
  }
  if (!body.username) {
    return jsonResponse({ ok: false, code: "unknown" }, 400);
  }

  const client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const syntheticEmail = `${body.username.toLowerCase().trim()}@throughline.invalid`;

  // auth.users is not directly queryable via the client library's `.from()`
  // (it is not exposed through PostgREST by default); resolve the target
  // via the Admin API's own user list/lookup instead. Sketched as a single
  // getUserById-shaped call for clarity; the real implementation resolves
  // username -> user id via a small SECURITY DEFINER RPC (not yet written
  // this round, see backend/supabase/README.md's deferred list) since the
  // Admin API's list-by-email lookup shape varies by SDK version and was
  // not verified against a live project.
  const targetUserId = await resolveUserIdByEmail(client, syntheticEmail);
  if (!targetUserId) {
    return jsonResponse({ ok: false, code: "unknown" }, 404);
  }

  const { data: limitRows } = await client.rpc("check_admin_reset_rate_limit", {
    check_target_user_id: targetUserId,
  });
  if (limitRows?.[0]?.throttled) {
    return jsonResponse({ ok: false, code: "rate-limited" }, 429);
  }

  const temporaryPassword = generateTemporaryPassword();
  const { error: updateError } = await client.auth.admin.updateUserById(targetUserId, { password: temporaryPassword });
  if (updateError) {
    return jsonResponse({ ok: false, code: "unknown" }, 500);
  }
  await client.auth.admin.signOut(targetUserId, "others");
  await client.rpc("record_admin_reset", { target_user_id: targetUserId });

  return jsonResponse({ ok: true, temporaryPassword });
});

/** DEFERRED, named plainly (see the file header and build report): the
 * Admin API's username/email lookup shape needs a live project to pin down
 * exactly (list users with a filter vs. a dedicated getUserByEmail call
 * differ across supabase-js versions). Sketched as a stub so the control
 * flow above is complete and reviewable; the real lookup is a build-then-
 * verify item against a live project, not a design gap. */
async function resolveUserIdByEmail(
  client: ReturnType<typeof createClient>,
  email: string,
): Promise<string | null> {
  const { data } = await client.auth.admin.getUserById(email); // placeholder call shape, see note above
  return (data as { user?: { id?: string } } | null)?.user?.id ?? null;
}
