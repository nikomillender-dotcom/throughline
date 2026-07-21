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
 *  matching MockAuthStore's parity intent. */
function mapAuthError(err, context) {
  const status = err?.status;
  const msg = String(err?.message || err?.body?.msg || "").toLowerCase();

  if (context === "signUp") {
    if (status === 422 || msg.includes("already registered") || msg.includes("already exists")) {
      return "username-taken";
    }
    if (msg.includes("password") && (msg.includes("weak") || msg.includes("short") || msg.includes("least"))) {
      return "weak-password";
    }
    if (status === 429 || msg.includes("rate limit")) return "rate-limited";
    return "unknown";
  }
  if (context === "signIn") {
    if (status === 429 || msg.includes("rate limit")) return "rate-limited";
    // GoTrue returns 400 "Invalid login credentials" uniformly for both a
    // wrong username and a wrong password: this IS F9's enumeration-safety
    // property, provided by the real server, not simulated here.
    return "invalid-credentials";
  }
  if (context === "resetPasswordWithPin") {
    if (status === 429 || msg.includes("rate")) return "rate-limited";
    if (msg.includes("pin")) return "invalid-pin";
    if (msg.includes("password")) return "weak-password";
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
    const session = await this._client.auth.getSession();
    if (!session) return null;
    // The REST client's in-memory session survives only this page load; a
    // real deploy needs a persisted refresh token to restore a session
    // after reload. This adapter does not yet implement that persistence
    // (see the integration report's "not built this round" list); getSession
    // here reflects only the CURRENT in-memory session, matching what a
    // fresh page load would see before any restore logic exists.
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
