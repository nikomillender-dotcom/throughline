// Audit log (backend-spec.md section 2, 8.9): writes, merges, migrations,
// feed-token rotations, and wipes, with WHO and WHEN. Never skipped, never
// best-effort: if this insert fails the surrounding request should fail too
// (accountability is not optional when two people share one dataset).
import { newId } from "../lib/uuid.js";
import { nowISO } from "../lib/dateUtil.js";

export function record(db, { workspaceId, userId, action, targetType = null, targetId = null, meta = null }) {
  db.prepare(
    "INSERT INTO audit_log (id, workspace_id, user_id, action, target_type, target_id, at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(newId(), workspaceId, userId, action, targetType, targetId, nowISO(), meta ? JSON.stringify(meta) : null);
}

export function listForWorkspace(db, workspaceId, limit = 200) {
  return db
    .prepare("SELECT * FROM audit_log WHERE workspace_id = ? ORDER BY at DESC LIMIT ?")
    .all(workspaceId, limit);
}
