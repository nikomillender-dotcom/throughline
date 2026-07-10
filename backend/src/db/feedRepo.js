// Webcal feed tokens (backend-spec.md section 8.1, the sharpest exposure).
// The token itself is the credential (capability URL); we never store it in
// plaintext, only its SHA-256 hash, and we never log the raw token (see
// routes/feed.js, which strips it from the access-log line deliberately).
import { createHash, randomBytes } from "node:crypto";
import { nowISO } from "../lib/dateUtil.js";

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

/** Mints a new >=128-bit CSPRNG token (256 bits here) and revokes any prior one for this user. */
export function rotate(db, userId) {
  const token = randomBytes(32).toString("base64url"); // 256 bits of entropy
  const now = nowISO();
  db.prepare(
    `INSERT INTO feed_tokens (user_id, token_hash, rotated_at, revoked_at) VALUES (?, ?, ?, NULL)
     ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash, rotated_at=excluded.rotated_at, revoked_at=NULL`
  ).run(userId, hashToken(token), now);
  return token;
}

/** Resolve a raw feed token to a user id, or null if unknown/revoked. Constant-time-ish via hash lookup (index scan, not a linear compare loop). */
export function resolveToken(db, token) {
  if (!token) return null;
  const row = db
    .prepare("SELECT user_id FROM feed_tokens WHERE token_hash = ? AND revoked_at IS NULL")
    .get(hashToken(token));
  return row ? row.user_id : null;
}

export function revoke(db, userId) {
  db.prepare("UPDATE feed_tokens SET revoked_at = ? WHERE user_id = ?").run(nowISO(), userId);
}

// ---- Fix A4: monotonic-per-UID SEQUENCE tracking for the feed ----

export function getMaxSequence(db, workspaceId, uid) {
  const row = db
    .prepare("SELECT max_sequence FROM feed_sequence_counters WHERE workspace_id = ? AND uid = ?")
    .get(workspaceId, uid);
  return row ? row.max_sequence : 0;
}

export function bumpMaxSequence(db, workspaceId, uid, value) {
  db.prepare(
    `INSERT INTO feed_sequence_counters (workspace_id, uid, max_sequence) VALUES (?, ?, ?)
     ON CONFLICT(workspace_id, uid) DO UPDATE SET max_sequence = excluded.max_sequence`
  ).run(workspaceId, uid, value);
}
