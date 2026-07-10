// v2 NEW (backend-spec-v2.md section 7.1): the last first-login migration's
// MergeResult for a workspace, so GET /api/migration/last-result can return
// it once and "migrated: false" after acknowledge. Deliberately a separate
// table from audit_log: audit_log is an append-only accountability trail
// (never mutated after the fact), this is mutable application read-state
// (the whole point is that "acknowledged" flips it).
import { nowISO } from "../lib/dateUtil.js";

export function record(db, workspaceId, result) {
  db.prepare(
    `INSERT INTO migration_results (workspace_id, result_json, ran_at, acknowledged_at)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(workspace_id) DO UPDATE SET result_json=excluded.result_json, ran_at=excluded.ran_at, acknowledged_at=NULL`
  ).run(workspaceId, JSON.stringify(result), nowISO());
}

export function get(db, workspaceId) {
  return db.prepare("SELECT * FROM migration_results WHERE workspace_id = ?").get(workspaceId);
}

export function acknowledge(db, workspaceId) {
  db.prepare("UPDATE migration_results SET acknowledged_at = ? WHERE workspace_id = ?").run(nowISO(), workspaceId);
}
