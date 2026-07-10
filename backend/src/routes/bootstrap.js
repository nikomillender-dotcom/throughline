// GET /api/bootstrap (backend-spec-v2.md section 4, extended by
// backend-spec-v2.1.md section 4): hydrates the client in one round trip AND
// runs, in order:
//   1. the per-workspace CONTENT migration for already-stored v1 rows
//      (services/workspaceMigration.js), if this workspace predates v2;
//   1.5. the per-workspace CONTENT migration for already-stored v2 rows
//      (services/workspaceMigrationV3.js, v2.1 NEW), if this workspace
//      predates v3 (the promise carry-over onto resident activities). Runs
//      AFTER step 1 so a genuinely ancient v1 workspace goes 1->2->3 across
//      two sequential lazy passes in one bootstrap call.
//   2. the first-login JSON-ingest migration if a pending import is staged
//      (section 6), reusing the exact same merge code path as
//      POST /api/import (services/merge.js runMerge), just with snapshotKind
//      "pre-migration" for a clearer audit trail.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as pendingImportsRepo from "../db/pendingImportsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as migrationResultsRepo from "../db/migrationResultsRepo.js";
import * as lastImportSnapshotRepo from "../db/lastImportSnapshotRepo.js";
import * as changeBus from "../services/changeBus.js";
import { assertImportShape, runMerge, toWireMergeResult, CURRENT_SCHEMA_VERSION } from "../services/merge.js";
import { seedUserNameFrom } from "../lib/migrate.js";
import { ensureWorkspaceContentMigrated } from "../services/workspaceMigration.js";
import { ensureWorkspaceContentMigratedV3 } from "../services/workspaceMigrationV3.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, HttpError } from "../httpUtil.js";

export function registerBootstrapRoute(router, db) {
  router.get("/api/bootstrap", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);

    // Step 1: bring any already-stored v1 content up to v2 shape (the
    // "Event: " backfill on rows that were never part of a JSON import).
    // No-op for the common case (a workspace already at schemaVersion 2+).
    ensureWorkspaceContentMigrated(db, workspaceId, { userId });

    // Step 1.5 (v2.1 NEW): bring any already-stored v2 content up to v3
    // shape (the promise carry-over onto resident activities). No-op for
    // the common case (a workspace already at schemaVersion 3).
    ensureWorkspaceContentMigratedV3(db, workspaceId, { userId });

    // Step 2: consume a staged first-login JSON import, if any.
    const pending = pendingImportsRepo.takePending(db, workspaceId);
    if (pending) {
      const settingsBeforeMerge = settingsRepo.get(db, workspaceId);
      const isFreshWorkspace = !settingsBeforeMerge.lastSyncAt; // first-ever merge for this workspace
      const wasV1File = pending.schemaVersion === 1;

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
      lastImportSnapshotRepo.record(db, workspaceId, result._snapshotId);

      // v2 section 6.5: the userName seed is allowed in exactly ONE place,
      // the trial owner's own first-ever migration into their fresh
      // workspace. A later import (from the other person's phone, or any
      // import once lastSyncAt is already set) must never reseed or flip it.
      if (wasV1File && isFreshWorkspace) {
        const seeded = seedUserNameFrom(pending.settings);
        settingsRepo.patch(db, workspaceId, { userName: seeded });
      }

      // v2 section 7.1: persist a counts-only summary so
      // GET /api/migration/last-result can return it once. NEVER store the
      // full MergeResult (which carries partner labels and field values in
      // cleartext, defeating the encryption boundary; see Frederick B1).
      // The client migration-result panel only renders counts, so this
      // satisfies every consumer with zero UX loss.
      const migrationCounts = {
        added: result.added.length,
        updated: result.updated.length,
        conflicts: result.conflicts.length,
        needsFix: result.needsFix.length,
        snapshotFileName: result.snapshotFileName,
      };
      migrationResultsRepo.record(db, workspaceId, migrationCounts);
      auditRepo.record(db, { workspaceId, userId, action: "migration.applied", meta: migrationCounts });
      changeBus.emit(workspaceId, { type: "all" });
    }

    const storeFile = {
      app: "throughline",
      schemaVersion: CURRENT_SCHEMA_VERSION,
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
