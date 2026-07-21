// Throughline v3 self-serve PIN password reset Edge Function
// (backend-spec-v3.md sections 3, 10; F2, F9, F10, H8, SF6). Backs
// AuthStore.resetPasswordWithPin(username, pin, newPassword). Runs with the
// service-role key (never shipped to any client) because it must call
// verify_recovery_pin (locked to service_role) and the Auth Admin API
// (password set, other-device session revoke), neither reachable from a
// client JWT.
//
// SCOPE / HONESTY: reasoned against 0001..0005 (verify_recovery_pin,
// check_reset_rate_limit, record_password_reset_attempt, record_pin_reset,
// all verified by the pglite suite) and reviewed with `tsc --noEmit`
// against the ambient Deno shim; never executed against a real Deno runtime
// or a live Supabase project (none exists). Named honestly in the build
// report.
//
// Order of operations, F2/F9/F10/H8 all apply:
//   1. Rate-limit check FIRST (H8: capped backoff per username + per-IP,
//      never a hard lock), keyed on the PRESENTED username whether or not
//      it resolves (SF6, no enumeration signal from timing OR from the
//      rate limiter's own bucket existing/not-existing).
//   2. verify_recovery_pin (constant-time-shaped, SF6) resolves the account
//      or raises 'invalid-credentials'; mapped to AuthErrorCode
//      'invalid-pin' in the response (F2's lossless posture: this is the
//      ONLY thing that can fail here, there is no key to strand).
//   3. On success: set the new password via the Admin API, revoke every
//      OTHER session (a stolen recovery PIN should not also inherit a
//      still-logged-in device's session), record the attempt AND the
//      security notice (SF6's other half, get_recent_security_notice()).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, handleOptions } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const MIN_PASSWORD_LENGTH = 10; // SF7, open-questions.md item 12.4: 10-12, no composition rules

interface ResetBody {
  username?: string;
  pin?: string;
  newPassword?: string;
}

function clientIp(req: Request): string | null {
  // Supabase Edge Functions run behind a proxy that sets this; never trust
  // a client-supplied header instead (no such header is read here).
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, code: "unknown" }, 405);
  }

  let body: ResetBody;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, code: "unknown" }, 400);
  }
  const { username, pin, newPassword } = body;
  if (!username || !pin || !newPassword) {
    return jsonResponse({ ok: false, code: "unknown" }, 400);
  }

  const client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const ip = clientIp(req);

  // 1. Rate limit, before anything else touches verify_recovery_pin.
  const { data: limitRows, error: limitError } = await client.rpc("check_reset_rate_limit", {
    input_username: username,
    input_ip: ip,
  });
  if (limitError) {
    return jsonResponse({ ok: false, code: "unknown" }, 500);
  }
  const limit = limitRows?.[0];
  if (limit?.throttled) {
    return jsonResponse({ ok: false, code: "rate-limited" }, 429);
  }

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    await client.rpc("record_password_reset_attempt", { input_username: username, input_ip: ip, did_succeed: false });
    return jsonResponse({ ok: false, code: "weak-password" }, 422);
  }

  // 2. verify_recovery_pin: constant-time-shaped, raises on any failure.
  let targetUserId: string;
  try {
    const { data, error } = await client.rpc("verify_recovery_pin", { input_username: username, input_pin: pin });
    if (error || !data) throw error ?? new Error("no user id returned");
    targetUserId = data as string;
  } catch {
    await client.rpc("record_password_reset_attempt", { input_username: username, input_ip: ip, did_succeed: false });
    return jsonResponse({ ok: false, code: "invalid-pin" }, 401);
  }

  // 3. Success: set the new password, revoke other sessions, record both
  // the attempt (succeeded=true) and the security notice.
  const { error: updateError } = await client.auth.admin.updateUserById(targetUserId, { password: newPassword });
  if (updateError) {
    return jsonResponse({ ok: false, code: "unknown" }, 500);
  }
  await client.auth.admin.signOut(targetUserId, "others");
  await client.rpc("record_password_reset_attempt", { input_username: username, input_ip: ip, did_succeed: true });
  await client.rpc("record_pin_reset", { target_user_id: targetUserId });

  return jsonResponse({ ok: true });
});
