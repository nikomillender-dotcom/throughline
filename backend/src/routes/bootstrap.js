// GET /api/bootstrap (backend-spec.md section 4): hydrates the client in one
// round trip AND triggers the first-login migration if a pending import is
// staged for this workspace (section 6). Migration reuses the exact same
// merge code path as POST /api/import (services/merge.js runMerge), just
// with snapshotKind "pre-migration" for a clearer audit trail.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as pendingImportsRepo from "../db/pendingImportsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { assertImportShape, runMerge } from "../services/merge.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, HttpError } from "../httpUtil.js";

export function registerBootstrapRoute(router, db) {
  router.get("/api/bootstrap", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);

    const pending = pendingImportsRepo.takePending(db, workspaceId);
    if (pending) {
      let file;
      try {
        file = assertImportShape(pending);
      } catch (err) {
        // A malformed staged file must not silently vanish: mark it consumed
        // (so bootstrap does not loop retrying it on every load) but log the
        // failure loudly in the audit trail for an operator to investigate.
        pendingImportsRepo.markConsumed(db, workspaceId);
        auditRepo.record(db, { workspaceId, userId, action: "migration.failed", meta: { error: err.message } });
        throw new HttpError(500, `A staged migration for this workspace could not be applied: ${err.message}`);
      }
      const result = runMerge(db, { workspaceId, file, snapshotKind: "pre-migration" });
      pendingImportsRepo.markConsumed(db, workspaceId);
      // Store the FULL MergeResult (not just counts): backend-spec.md section
      // 4 defines bootstrap's return type as StoreFile only, with no stated
      // mechanism for surfacing a migration's conflicts/needsFix back to a
      // human reviewer. Flagged as an open question in the report. Pending a
      // contract answer, the full result is retrievable via the additive,
      // out-of-contract GET /api/migration/last-result (routes/migration.js),
      // the same "flag loudly, do not improvise a UI" posture Lysithea used
      // for her four additive DataStore methods.
      auditRepo.record(db, { workspaceId, userId, action: "migration.applied", meta: result });
      changeBus.emit(workspaceId, { type: "all" });
    }

    const storeFile = {
      app: "throughline",
      schemaVersion: 1,
      exportedAt: null,
      settings: settingsRepo.get(db, workspaceId),
      contacts: contactsRepo.listAll(db, workspaceId),
      activities: activitiesRepo.listAll(db, workspaceId),
      sequences: [],
      weeklyThree: [],
    };
    sendJson(res, 200, storeFile);
  });
}
