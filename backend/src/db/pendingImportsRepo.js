// Staged first-login migration input (section 6). scripts/stage-migration.js
// writes a row here (operator-run, out of band); the next GET /api/bootstrap
// for that workspace consumes it through the SAME merge path as
// POST /api/import (section 6: "The migration IS an importAll against a
// fresh workspace").
import { nowISO } from "../lib/dateUtil.js";

export function stage(db, workspaceId, fileObj) {
  db.prepare(
    `INSERT INTO pending_imports (workspace_id, file_json, staged_at, consumed_at) VALUES (?, ?, ?, NULL)
     ON CONFLICT(workspace_id) DO UPDATE SET file_json=excluded.file_json, staged_at=excluded.staged_at, consumed_at=NULL`
  ).run(workspaceId, JSON.stringify(fileObj), nowISO());
}

export function takePending(db, workspaceId) {
  const row = db
    .prepare("SELECT * FROM pending_imports WHERE workspace_id = ? AND consumed_at IS NULL")
    .get(workspaceId);
  if (!row) return null;
  return JSON.parse(row.file_json);
}

export function markConsumed(db, workspaceId) {
  db.prepare("UPDATE pending_imports SET consumed_at = ? WHERE workspace_id = ?").run(nowISO(), workspaceId);
}
