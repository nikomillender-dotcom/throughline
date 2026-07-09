// ADDITIVE, out-of-contract endpoint (see the note in routes/bootstrap.js):
// backend-spec.md defines GET /api/bootstrap's return type as StoreFile only
// and does not state how a migration's conflicts/needsFix reach a human
// reviewer. This exposes the most recent migration's full MergeResult for
// the workspace so a future review UI has something to call. Flagged to the
// Manager as an open question, not a silent invention; not part of the
// locked DataStore contract.
import * as auditRepo from "../db/auditRepo.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson } from "../httpUtil.js";

export function registerMigrationRoutes(router, db) {
  router.get("/api/migration/last-result", async (req, res) => {
    const { workspaceId } = requireAuth(db, req);
    const rows = db
      .prepare(
        "SELECT meta_json, at FROM audit_log WHERE workspace_id = ? AND action = 'migration.applied' ORDER BY at DESC LIMIT 1"
      )
      .all(workspaceId);
    if (rows.length === 0) return sendJson(res, 200, null);
    sendJson(res, 200, { ...JSON.parse(rows[0].meta_json), appliedAt: rows[0].at });
  });
}
