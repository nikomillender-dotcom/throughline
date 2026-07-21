// THE REAL AuthStore, implements contract.v3.js's AuthStore against Hubert's
// Supabase Auth (backend-spec-v3.md's auth section, backend/supabase/README.md
// "Endpoint-by-endpoint"). Swaps for MockAuthStore with ZERO screen changes
// (every screen reads ctx.authStore, never a class directly, per Lysithea's
// own build-report note).
//
// No email field is EVER shown to or requested from the user; the synthetic
// `${username}@throughline.invalid` address is an internal GoTrue identifier
// only (backend-spec-v3.md's auth section, F1/F9).
//
// PROVEN against Hubert's local pglite harness (verification/
// verify_v3_supabase_seam.mjs), NOT against a live Supabase project (none
// exists, see the integration report's seam-wiring section). GoTrue itself
// (password hashing, session issuance, rate limiting at the platform level)
// is stubbed by the harness the same way Hubert's own test suite stubs it;
// this file's OWN logic (the RPC calls it makes, the error-code mapping, the
// PIN display formatting) is what the proving-ground test actually exercises
// end to end.

const PIN_GROUPS = [4, 4, 5]; // matches generate_recovery_pin's 13-char output (Ruling A)

function formatPinForDisplay(raw) {
  const groups = [];
  let cursor = 0;
  for (const len of PIN_GROUPS) {
    groups.push(raw.slice(cursor, cursor + len));
    cursor += len;
  }
  return groups.join("-");
}

function usernameToEmail(username) {
  return `${String(username || "").trim().toLowerCase()}@throughline.invalid`;
}

function emailToUsername(email) {
  return String(email || "").split("@")[0];
}

/** Maps a GoTrue/PostgREST error to the contract's closed AuthErrorCode set.
 *  F9: signIn's mapping is DELIBERATELY the same "invalid-credentials" code
 *  whether the username does not exist or the password is wrong, matching
 *  GoTrue's own native behavior (it does not distinguish either) and
 *  matching MockAuthStore's parity intent.
 *
 *  SF-D fix (Frederick's v3 checkpoint): the prior version picked
 *  signUp/reset codes by sniffing GoTrue's error MESSAGE TEXT first, which
 *  is brittle against a wording change on a server this app does not
 *  control. Hardened to a strict priority order, every branch below:
 *    1. err.body's own machine-readable field, where WE control the wire
 *       format (only resetPasswordWithPin: it calls OUR reset-password Edge
 *       Function, which already returns a stable `code` field, never prose,
 *       on every deliberate failure).
 *    2. HTTP STATUS CODE, GoTrue's own documented convention (422 for
 *       signUp's "already registered", 429 for rate limits everywhere).
 *    3. Message-text substring matching, LAST, explicitly labeled below as
 *       the fallback it is: a wording change degrades a specific code to
 *       "unknown" (a UX miss) rather than mis-mapping to a WRONG specific
 *       code, and can never happen at all for resetPasswordWithPin since
 *       tier 1 already resolves it from our own function's stable field.
 *  F9's enumeration-safety posture is unchanged by this hardening: signIn
 *  still returns the SAME "invalid-credentials" code for every failure
 *  path except a real 429, so no wording OR status change anywhere in
 *  GoTrue can turn signIn into an oracle. */
// Exported (only) for direct unit testing (verification/
// verify_v3_fix_round_seam.mjs's SF-D regression tests): a pure function of
// (err, context), cheapest and most precise to test directly against
// constructed err shapes rather than only indirectly through a full HTTP
// round trip. Not part of the AuthStore's own public contract surface.
export function mapAuthError(err, context) {
  const status = err?.status;
  const msg = String(err?.message || err?.body?.msg || "").toLowerCase();

  if (context === "signUp") {
    if (status === 429) return "rate-limited"; // checked first: unambiguous, never confused with anything else
    if (status === 422) return "username-taken"; // GoTrue's real status for signUp's "already registered"
    if (status === 400) {
      // 400 covers several signUp validation failures and GoTrue does not
      // give weak-password its own distinct status; message text is the
      // fallback WITHIN this bucket only, never checked before status.
      if (msg.includes("password") && (msg.includes("weak") || msg.includes("short") || msg.includes("least") || msg.includes("character"))) {
        return "weak-password";
      }
    }
    // Last-resort, labeled fallback for a self-hosted/older GoTrue that
    // uses a different status than 422/400 for these same failures.
    if (msg.includes("already registered") || msg.includes("already exists")) return "username-taken";
    if (msg.includes("rate limit")) return "rate-limited";
    return "unknown";
  }
  if (context === "signIn") {
    if (status === 429) return "rate-limited";
    // F9: every other status or message maps to the SAME code, on purpose.
    // GoTrue returns 400 "Invalid login credentials" uniformly for both a
    // wrong username and a wrong password: this IS F9's enumeration-safety
    // property, provided by the real server, not simulated here. No further
    // status/message branching belongs in this branch, ever.
    return "invalid-credentials";
  }
  if (context === "resetPasswordWithPin") {
    // Tier 1: our OWN reset-password Edge Function (backend/supabase/
    // functions/reset-password/index.ts) already returns a machine-readable
    // `code` field ("rate-limited" | "weak-password" | "invalid-pin") on
    // every deliberate failure. Its non-2xx responses (429/422/401) land
    // HERE (in the catch, via SupabaseRestClient._request's throw-on-non-ok),
    // not in the { ok: false } branch resetPasswordWithPin's try block
    // checks for, since a non-2xx body never resolves as a success value;
    // err.body is still the function's real parsed JSON, so its `code`
    // field is the most authoritative signal available, and it can never
    // drift out of sync with this mapping without a change to this same
    // repo in the same commit.
    const bodyCode = err?.body?.code;
    if (bodyCode === "rate-limited" || bodyCode === "weak-password" || bodyCode === "invalid-pin") {
      return bodyCode;
    }
    // Tier 2: status code, matching the function's own documented choices,
    // for the rare case the body did not parse as the expected JSON shape.
    if (status === 429) return "rate-limited";
    if (status === 422) return "weak-password";
    if (status === 401) return "invalid-pin";
    // Tier 3: labeled message-text fallback, only for a transport-level
    // failure this function never deliberately returns (e.g. a gateway
    // timeout whose body is plain text, not our JSON shape).
    if (msg.includes("rate")) return "rate-limited";
    if (msg.includes("password")) return "weak-password";
    if (msg.includes("pin")) return "invalid-pin";
    return "invalid-pin";
  }
  return "unknown";
}

export class SupabaseAuthStore {
  /** @param {import("./supabaseRestClient.js").SupabaseRestClient} client */
  constructor(client) {
    this._client = client;
    this._listeners = new Set();
    this._client.auth.onAuthStateChange((session) => {
      this._notify(session ? this._sessionToAccount(session) : null);
    });
  }

  _sessionToAccount(session) {
    const user = session?.user;
    if (!user) return null;
    return {
      username: user.user_metadata?.username || emailToUsername(user.email),
      createdAt: user.created_at || new Date().toISOString(),
    };
  }

  _notify(account) {
    for (const l of this._listeners) l(account);
  }

  async getSession() {
    // SF-C fix (Frederick's v3 checkpoint): first check the in-memory
    // session (the common case, already-signed-in-this-page-load); if that
    // is empty (the reload case this fix targets), fall through to the
    // REST client's own persisted-refresh-token restore. A dead/expired
    // refresh token resolves to null here too (the client already clears
    // the dead value itself), which is the honest re-auth UX: the caller
    // sees "no session," same shape as a true first-time visit, never a
    // thrown error out of this method.
    let session = await this._client.auth.getSession();
    if (!session) session = await this._client.restoreSession();
    if (!session) return null;
    return this._sessionToAccount(session);
  }

  async signUp(username, password) {
    const uname = String(username || "").trim();
    try {
      await this._client.auth.signUp({
        email: usernameToEmail(uname),
        password,
        data: { username: uname },
      });
    } catch (err) {
      return { ok: false, code: mapAuthError(err, "signUp") };
    }
    // handle_new_user() has now fired server-side (workspace + settings
    // seeded); mint the one-time recovery PIN exactly like the mock does.
    let raw;
    try {
      raw = await this._client.rpc("generate_recovery_pin", {});
    } catch (err) {
      // Signup itself succeeded; the PIN mint failing is a real but
      // recoverable problem (regenerateRecoveryPin can retry once signed
      // in). Surface success without a PIN rather than silently inventing one.
      return { ok: true };
    }
    return { ok: true, recoveryPin: formatPinForDisplay(raw) };
  }

  async signIn(username, password) {
    try {
      await this._client.auth.signInWithPassword({
        email: usernameToEmail(username),
        password,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, code: mapAuthError(err, "signIn") };
    }
  }

  async signOut(scope = "this-device") {
    // GoTrue's real scope values are "global" | "local" | "others";
    // AccountInfo's contract scope is "this-device" | "all-devices". This is
    // the REAL distinction the mock's file header names as impossible to
    // fake in a single browser: "global" genuinely revokes every refresh
    // token server-side, not just this tab's in-memory session.
    await this._client.auth.signOut({ scope: scope === "all-devices" ? "global" : "local" });
  }

  async resetPasswordWithPin(username, pin, newPassword) {
    // verify_recovery_pin is service-role-only (locked down per Frederick's
    // B3 ruling); this MUST go through the reset-password Edge Function,
    // which holds the service-role key server-side and performs the rate
    // limit check, the PIN verify, the Admin API password change, and the
    // other-device session revocation in one trusted call. This client never
    // sees or needs a service-role key.
    try {
      // Found while hardening SF-D: reset-password's real non-2xx responses
      // (429/422/401, see the Edge Function's own status choices) throw
      // inside functions.invoke -> _request (any non-2xx status is not
      // res.ok), landing in the catch below, NOT this `result?.ok === false`
      // branch. That branch is genuine belt-and-suspenders for a future
      // version of the function that chooses to signal failure with a 200
      // status instead (a legitimate alternative REST design), not dead
      // code to delete; today's actual function never takes it, and
      // mapAuthError's own tier-1 check (err.body.code) is what actually
      // resolves every current failure correctly.
      const result = await this._client.functions.invoke("reset-password", {
        body: { username, pin, newPassword },
      });
      if (result?.ok === false) {
        return { ok: false, code: result.code || "invalid-pin" };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, code: mapAuthError(err, "resetPasswordWithPin") };
    }
  }

  async regenerateRecoveryPin() {
    const raw = await this._client.rpc("generate_recovery_pin", {});
    return { recoveryPin: formatPinForDisplay(raw) };
  }

  subscribeAuth(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }
}
