// GET /api/export, POST /api/import, POST /api/wipe (backend-spec.md
// section 4, 6, 7, 8.8).
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as snapshotsRepo from "../db/snapshotsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { assertImportShape, runMerge, ImportShapeError } from "../services/merge.js";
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
      schemaVersion: 1,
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
    sendJson(res, 200, result);
  });

  router.post("/api/wipe", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    // TRUE delete (section 8.8): data AND snapshots/backups, never a soft
    // flag. The audit_log itself is deliberately NOT purged here: wipe is a
    // legitimate user action, not a way to erase the record that it happened
    // (accountability, section 8.9, survives the very action it is
    // accounting for).
    db.prepare("DELETE FROM contacts WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM activities WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM feed_sequence_counters WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM pending_imports WHERE workspace_id = ?").run(workspaceId);
    snapshotsRepo.deleteAllForWorkspace(db, workspaceId);
    settingsRepo.resetToDefaults(db, workspaceId, defaultSettings());
    auditRepo.record(db, { workspaceId, userId, action: "wipe" });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, { ok: true });
  });
}
