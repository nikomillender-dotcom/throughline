// Session tokens (backend-spec.md section 2, 8.4). We never store the raw
// session token, only a SHA-256 hash of it, mirroring the feed-token posture
// (section 8.1: "treat the token as a secret ... stored hashed"). A session
// token has 256 bits of CSPRNG entropy, so hashing (not a slow KDF) is the
// right tool: the goal is "a DB leak does not hand out live sessions", not
// "resist offline brute force of a human-chosen secret" (that is the
// password case, which uses argon2id instead, see auth/passwords.js).
import { createHash, randomBytes } from "node:crypto";
import { nowISO } from "../lib/dateUtil.js";
import { config } from "../config.js";

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function issueSession(db, { userId, workspaceId }) {
  const token = randomBytes(32).toString("base64url"); // 256 bits
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlHours * 3600 * 1000);
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, workspace_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).run(hashToken(token), userId, workspaceId, now.toISOString(), expires.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

/** Returns { userId, workspaceId } or null. Never trust anything but this lookup for authz. */
export function resolveSession(db, token) {
  if (!token) return null;
  const row = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(hashToken(token));
  if (!row) return null;
  if (row.expires_at < nowISO()) {
    revokeSession(db, token);
    return null;
  }
  return { userId: row.user_id, workspaceId: row.workspace_id };
}

export function revokeSession(db, token) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function revokeAllSessionsForUser(db, userId) {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}
