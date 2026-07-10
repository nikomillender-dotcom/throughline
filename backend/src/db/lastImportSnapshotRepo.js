// v2 NEW (backend-spec-v2.md section 7.2): tracks the most recent import (or
// first-login migration)'s pre-merge snapshot for a workspace, so
// POST /api/import/undo can atomically restore it exactly once. A second
// undo call with nothing pending 409s ("Nothing to undo.").
import { nowISO } from "../lib/dateUtil.js";

export function record(db, workspaceId, snapshotId) {
  db.prepare(
    `INSERT INTO last_import_snapshot (workspace_id, snapshot_id, created_at, undone_at)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(workspace_id) DO UPDATE SET snapshot_id=excluded.snapshot_id, created_at=excluded.created_at, undone_at=NULL`
  ).run(workspaceId, snapshotId, nowISO());
}

export function get(db, workspaceId) {
  return db.prepare("SELECT * FROM last_import_snapshot WHERE workspace_id = ?").get(workspaceId);
}

export function markUndone(db, workspaceId) {
  db.prepare("UPDATE last_import_snapshot SET undone_at = ? WHERE workspace_id = ?").run(nowISO(), workspaceId);
}
