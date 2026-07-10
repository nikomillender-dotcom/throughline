// At-rest field-level encryption (backend-spec.md section 8.3): AES-256-GCM
// for the contact PII columns (contactName, email, phone, promise, notes on
// Contact; notes on Activity) and for server-side exports/pre-migration
// snapshots (themselves plaintext PII dumps, section 6 and 8.3).
//
// Key source: THROUGHLINE_DATA_KEY env var, 32 raw bytes, base64-encoded.
// Never hardcode a key or default to a derived-from-nothing key; the server
// refuses to start without one (see src/config.js). `npm run generate-key`
// mints one for local/dev use.
//
// Whole-database-file encryption at rest (e.g. an encrypted disk volume) is
// an infrastructure/deploy concern outside this application's code and is
// flagged separately in the report; this module covers what the app can
// directly guarantee regardless of where the .sqlite file physically lives.

import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_LEN = 12; // 96-bit nonce, standard for GCM
const TAG_LEN = 16;

let _key = null;

export function initKey(base64Key) {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error(
      `THROUGHLINE_DATA_KEY must decode to exactly 32 bytes (got ${key.length}). Run "npm run generate-key".`
    );
  }
  _key = key;
}

function requireKey() {
  if (!_key) throw new Error("Encryption key not initialized. Call initKey() at startup (see config.js).");
  return _key;
}

/** Encrypt a UTF-8 string field. Returns a Buffer: iv(12) || authTag(16) || ciphertext. Null/undefined/"" pass through as null (no ciphertext for empty optional fields, avoids leaking length patterns for the common empty case and keeps DB NULLs meaningful). */
export function encryptField(plaintext) {
  if (plaintext == null || plaintext === "") return null;
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, requireKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

/** Decrypt a Buffer produced by encryptField. Returns "" for null (matches the contract's "" default for empty freehand fields). */
export function decryptField(buf) {
  if (buf == null) return "";
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const iv = b.subarray(0, IV_LEN);
  const tag = b.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ciphertext = b.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, requireKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/** Encrypt an arbitrary JSON-serializable object (used for snapshot/export files at rest). Returns a Buffer. */
export function encryptJSON(obj) {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, requireKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function decryptJSON(buf) {
  const text = decryptField(buf);
  return text === "" ? null : JSON.parse(text);
}
