// ADDITIVE, out-of-contract endpoints (backend-spec-v2.md section 7.1): the
// consumer for GET /api/bootstrap's first-login migration, adjudicated in
// v2 to the exact shape { migrated, ranAt, result }. Neither endpoint
// touches the frozen DataStore contract block.
import * as migrationResultsRepo from "../db/migrationResultsRepo.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, parseQuery } from "../httpUtil.js";

export function registerMigrationRoutes(router, db) {
  router.get("/api/migration/last-result", async (req, res, { url }) => {
    const { workspaceId } = requireAuth(db, req);
    const q = parseQuery(url);
    const row = migrationResultsRepo.get(db, workspaceId);

    if (!row || row.acknowledged_at) {
      return sendJson(res, 200, { migrated: false, ranAt: row ? row.ran_at : null, result: null });
    }
    if (q.acknowledge === "1") {
      migrationResultsRepo.acknowledge(db, workspaceId);
      return sendJson(res, 200, { migrated: false, ranAt: row.ran_at, result: null });
    }
    sendJson(res, 200, { migrated: true, ranAt: row.ran_at, result: JSON.parse(row.result_json) });
  });

  // Sibling POST for a client that prefers an explicit "mark seen" call over
  // the ?acknowledge=1 query flag on the GET above. Both do the same thing.
  router.post("/api/migration/acknowledge", async (req, res) => {
    const { workspaceId } = requireAuth(db, req);
    migrationResultsRepo.acknowledge(db, workspaceId);
    sendJson(res, 200, { ok: true });
  });
}
