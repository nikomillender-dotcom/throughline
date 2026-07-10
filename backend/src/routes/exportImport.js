// GET /api/export, POST /api/import, POST /api/wipe (backend-spec-v2.md
// section 4, 6, 7, 8.8), and the v2 leftover POST /api/import/undo (section
// 7.2): an atomic, server-side, single-level undo of the last import,
// replacing the fragile wipe-then-replay-every-record strategy the demo
// HttpDataStore used.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as snapshotsRepo from "../db/snapshotsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as lastImportSnapshotRepo from "../db/lastImportSnapshotRepo.js";
import * as changeBus from "../services/changeBus.js";
import { assertImportShape, runMerge, toWireMergeResult, ImportShapeError, CURRENT_SCHEMA_VERSION } from "../services/merge.js";
import { defaultSettings } from "../lib/validators.js";
import { nowISO } from "../lib/dateUtil.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, HttpError } from "../httpUtil.js";

export function registerExportImportRoutes(router, db) {
  router.get("/api/export", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const now = nowISO();
    settingsRepo.setLastBackupAt(db, workspaceId, now);
    const storeFile = {
      app: "throughline",
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: now,
      settings: settingsRepo.get(db, workspaceId),
      contacts: contactsRepo.listAll(db, workspaceId),
      activities: activitiesRepo.listAll(db, workspaceId),
      sequences: [],
      weeklyThree: [],
    };
    auditRepo.record(db, { workspaceId, userId, action: "export" });
    changeBus.emit(workspaceId, { type: "settings" });
    sendJson(res, 200, storeFile);
  });

  router.post("/api/import", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const body = await readJsonBody(req);
    let file;
    try {
      file = assertImportShape(body);
    } catch (err) {
      if (err instanceof ImportShapeError) throw new HttpError(400, err.message);
      throw err;
    }
    const result = runMerge(db, { workspaceId, file, snapshotKind: "pre-import" });
    lastImportSnapshotRepo.record(db, workspaceId, result._snapshotId);
    auditRepo.record(db, {
      workspaceId,
      userId,
      action: "import",
      meta: {
        added: result.added.length,
        updated: result.updated.length,
        conflicts: result.conflicts.length,
        needsFix: result.needsFix.length,
        snapshotFileName: result.snapshotFileName,
      },
    });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, toWireMergeResult(result));
  });

  // v2 NEW (section 7.2): atomic, single-level undo of the LAST import or
  // first-login migration for this workspace. Restores contacts, activities,
  // AND settings from the pre-merge snapshot that POST /api/import (and the
  // bootstrap-triggered first-login migration) already writes, in one
  // transaction. A second call with nothing pending 409s.
  router.post("/api/import/undo", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const pending = lastImportSnapshotRepo.get(db, workspaceId);
    if (!pending || pending.undone_at) {
      throw new HttpError(409, "Nothing to undo.");
    }
    const snapshot = snapshotsRepo.readSnapshot(db, workspaceId, pending.snapshot_id);
    if (!snapshot) {
      throw new HttpError(409, "Nothing to undo.");
    }

    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM activity_contacts WHERE workspace_id = ?").run(workspaceId);
      db.prepare("DELETE FROM activities WHERE workspace_id = ?").run(workspaceId);
      db.prepare("DELETE FROM contacts WHERE workspace_id = ?").run(workspaceId);
      for (const c of snapshot.contacts) contactsRepo.upsert(db, workspaceId, c);
      for (const a of snapshot.activities) activitiesRepo.upsert(db, workspaceId, a);
      // The ONE place undo touches Settings, and it is a restore, not an
      // import (section 7.2): lastSyncAt reverts to its pre-import value too,
      // which is correct, since the import itself is being erased.
      settingsRepo.restoreFromSnapshot(db, workspaceId, snapshot.settings);
      lastImportSnapshotRepo.markUndone(db, workspaceId);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: "import.undo", meta: { snapshotId: pending.snapshot_id } });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, { ok: true });
  });

  router.post("/api/wipe", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    // TRUE delete (section 8.8): data AND snapshots/backups, never a soft
    // flag. The audit_log itself is deliberately NOT purged here: wipe is a
    // legitimate user action, not a way to erase the record that it happened
    // (accountability, section 8.9, survives the very action it is
    // accounting for).
    db.prepare("DELETE FROM activity_contacts WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM contacts WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM activities WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM feed_sequence_counters WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM pending_imports WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM migration_results WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM last_import_snapshot WHERE workspace_id = ?").run(workspaceId);
    snapshotsRepo.deleteAllForWorkspace(db, workspaceId);
    settingsRepo.resetToDefaults(db, workspaceId, defaultSettings());
    auditRepo.record(db, { workspaceId, userId, action: "wipe" });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, { ok: true });
  });
}
