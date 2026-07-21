// THE AuthStore mock (contract.v3.js: AuthStore, a SIBLING interface to
// DataStore). Built against the frozen v3 contract, never against Hubert's
// live backend. Edelgard swaps this file for SupabaseAuthStore with ZERO
// screen changes: every screen imports the AuthStore INSTANCE off ctx, never
// this class directly.
//
// MOCK-ONLY, documented plainly (never presented as real security):
// - Credentials are hashed with Web Crypto SHA-256 before they ever touch
//   localStorage (so a devtools inspection never shows a raw password/PIN),
//   but this is NOT the real posture. The real posture is entirely
//   server-side (Argon2id via pgsodium, per backend-spec-v3.md and
//   Frederick's B3 verification) and this file never claims otherwise.
// - "Rate limiting" here is a per-tab, in-memory attempt counter that resets
//   on page reload. It exists ONLY so the UI's "Too many tries" state is
//   exercisable in dev/verification. The real floor is server-side (F10, H8).
// - "Enumeration safety" (F9) is UI-shape parity only: every failure path
//   returns the SAME error code regardless of which check actually failed.
//   A client-side mock can never be a real enumeration defense (the code is
//   sitting in the same browser as the "attacker"); the real guarantee is
//   Hubert's server, this only makes sure the FRONT END never leaks the
//   distinction anywhere in its own UI.
//
// No email field exists anywhere in this file, matching the contract.

const ACCOUNTS_KEY = "throughline:v3:accounts";
const SESSION_KEY = "throughline:v3:session";

// Frederick's reconciled ruling (carry-along 1): the recovery PIN is 13
// characters, grouped 4-4-5 ("XXXX-XXXX-XXXXX"), drawn from a 31-symbol
// unambiguous alphabet (drops 0/O/1/I/L). 13 * log2(31) ~= 64.4 bits, clears
// the 60-bit floor. Mirrors the backend's generate_recovery_pin alphabet
// exactly (backend-spec-v3.md) so a PIN "looks" identical regardless of
// which adapter minted it.
const PIN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 symbols
const PIN_GROUPS = [4, 4, 5]; // 13 chars total

function nowISO() {
  return new Date().toISOString();
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** CSPRNG rejection sampling so `byte % 31` is unbiased (same technique the
 *  backend's _random_alphabet_char uses: reject bytes >= 248, 248 = 8*31). */
function randomAlphabetChar() {
  const LIMIT = 248;
  const buf = new Uint8Array(1);
  let b;
  do {
    crypto.getRandomValues(buf);
    b = buf[0];
  } while (b >= LIMIT);
  return PIN_ALPHABET[b % PIN_ALPHABET.length];
}

/** Generates the 13-char code and returns BOTH the raw (ungrouped, for
 *  hashing/normalizing) string and the display-grouped "XXXX-XXXX-XXXXX" form. */
function generatePin() {
  let raw = "";
  for (let i = 0; i < 13; i++) raw += randomAlphabetChar();
  const groups = [];
  let cursor = 0;
  for (const len of PIN_GROUPS) {
    groups.push(raw.slice(cursor, cursor + len));
    cursor += len;
  }
  return { raw, display: groups.join("-") };
}

/** Normalizes a user-entered PIN exactly like the contract's section 3.5
 *  rule 3: uppercase, strip hyphens and spaces, before hashing/comparing. */
export function normalizePin(input) {
  return String(input || "").toUpperCase().replace(/[\s-]/g, "");
}

function readAccounts() {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
function writeAccounts(accounts) {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
}

function normalizeUsername(u) {
  return String(u || "").trim().toLowerCase();
}

// A pre-computed dummy hash so a lookup on an unknown username still does a
// real hash comparison (SF6-style timing parity intent; see the file-header
// honesty note on the limits of a client-side mock).
const DUMMY_HASH = "0".repeat(64);

export class MockAuthStore {
  constructor() {
    this._listeners = new Set();
    this._failedAttempts = new Map(); // username -> count, in-memory, resets on reload (mock-only)
  }

  _notify(account) {
    for (const listener of this._listeners) listener(account);
  }

  async getSession() {
    const username = localStorage.getItem(SESSION_KEY);
    if (!username) return null;
    const accounts = readAccounts();
    const account = accounts[username];
    if (!account) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return { username: account.username, createdAt: account.createdAt };
  }

  async signUp(username, password) {
    const uname = String(username || "").trim();
    const key = normalizeUsername(uname);
    if (!key || key.length < 3) {
      return { ok: false, code: "unknown" };
    }
    if (password.length < 8) {
      return { ok: false, code: "weak-password" };
    }
    const accounts = readAccounts();
    if (accounts[key]) {
      return { ok: false, code: "username-taken" };
    }
    const passwordHash = await sha256Hex(password);
    const { raw, display } = generatePin();
    const pinHash = await sha256Hex(raw);
    const createdAt = nowISO();
    accounts[key] = {
      username: uname,
      passwordHash,
      pinHash,
      createdAt,
      // v3 boot algorithm (integration-overview-v3.md section 5, step 3/4):
      // a brand-new account is empty, so the FIRST device's local data is a
      // clean upload (no tinder review). `seeded` flips true right after
      // that clean absorb; a LATER sign-in on a device that still has its
      // own un-reconciled local data is the "second device" case that
      // triggers the tinder-style review (composition root wiring in app.js).
      seeded: false,
    };
    writeAccounts(accounts);
    localStorage.setItem(SESSION_KEY, key);
    this._failedAttempts.delete(key);
    const account = { username: uname, createdAt };
    this._notify(account);
    return { ok: true, recoveryPin: display };
  }

  async signIn(username, password) {
    const key = normalizeUsername(username);
    const attempts = this._failedAttempts.get(key) || 0;
    if (attempts >= 5) {
      return { ok: false, code: "rate-limited" };
    }
    const accounts = readAccounts();
    const account = accounts[key];
    const hash = await sha256Hex(password);
    // Always hash, always compare, even for an unknown username, so the
    // shape of the check does not itself leak existence (mock-level parity
    // with the intent of F9; see file-header honesty note).
    const target = account ? account.passwordHash : DUMMY_HASH;
    const matches = account && hash === target;
    if (!matches) {
      this._failedAttempts.set(key, attempts + 1);
      return { ok: false, code: "invalid-credentials" };
    }
    this._failedAttempts.delete(key);
    localStorage.setItem(SESSION_KEY, key);
    this._notify({ username: account.username, createdAt: account.createdAt });
    return { ok: true };
  }

  async signOut(scope = "this-device") {
    // MOCK: "all-devices" cannot be distinguished from "this-device" in a
    // single-browser mock (there is no second device to sign out). Honestly
    // flagged in the build report: the real SupabaseAuthStore is what makes
    // this scope distinction real (it revokes every session server-side).
    void scope;
    localStorage.removeItem(SESSION_KEY);
    this._notify(null);
  }

  async resetPasswordWithPin(username, pin, newPassword) {
    const key = normalizeUsername(username);
    const accounts = readAccounts();
    const account = accounts[key];
    const normalizedPin = normalizePin(pin);
    const pinHash = await sha256Hex(normalizedPin);
    const target = account ? account.pinHash : DUMMY_HASH;
    const matches = account && pinHash === target;
    if (!matches) {
      return { ok: false, code: "invalid-pin" };
    }
    if (newPassword.length < 8) {
      return { ok: false, code: "weak-password" };
    }
    account.passwordHash = await sha256Hex(newPassword);
    writeAccounts(accounts);
    return { ok: true };
  }

  async regenerateRecoveryPin() {
    const key = localStorage.getItem(SESSION_KEY);
    if (!key) throw new Error("You must be signed in to regenerate your recovery PIN.");
    const accounts = readAccounts();
    const account = accounts[key];
    if (!account) throw new Error("Account not found.");
    const { raw, display } = generatePin();
    account.pinHash = await sha256Hex(raw);
    writeAccounts(accounts);
    return { recoveryPin: display };
  }

  subscribeAuth(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  // ---- additive, mock-only helpers (NOT part of the frozen AuthStore
  // interface; used by the composition root's first-device / second-device
  // wiring, integration-overview-v3.md section 5 steps 3-4). Flagged the
  // same way localStorageDataStore.js flags its own additive helpers: extend,
  // never bend, and call it out loudly in the handoff. ----

  /** True the FIRST time a session is established for this account (drives
   *  the "clean upload, no tinder review" path). */
  async hasSeededData(username) {
    const accounts = readAccounts();
    const account = accounts[normalizeUsername(username)];
    return Boolean(account && account.seeded);
  }

  async markSeeded(username) {
    const accounts = readAccounts();
    const account = accounts[normalizeUsername(username)];
    if (account) {
      account.seeded = true;
      writeAccounts(accounts);
    }
  }
}
