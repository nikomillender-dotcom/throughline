// Password hashing (backend-spec.md section 2, 8.4): "argon2id (preferred)
// or bcrypt". We use argon2id directly (the `argon2` package ships
// prebuilt native binaries for Windows/macOS/Linux, no compiler needed here,
// confirmed working in this environment). This is the ONE runtime npm
// dependency this backend adds, and it exists because the spec names this
// exact algorithm, not because we went looking for a framework.
import argon2 from "argon2";

export async function hashPassword(plaintext) {
  return argon2.hash(plaintext, { type: argon2.argon2id });
}

export async function verifyPassword(hash, plaintext) {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    return false;
  }
}
