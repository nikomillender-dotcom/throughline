// Settings endpoints (backend-spec.md section 4). PATCH shallow-merges and
// NEVER touches schemaVersion, even if a client sends one (stripped below).
import * as settingsRepo from "../db/settingsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody } from "../httpUtil.js";

export function registerSettingsRoutes(router, db) {
  router.get("/api/settings", async (req, res) => {
    const { workspaceId } = requireAuth(db, req);
    sendJson(res, 200, settingsRepo.get(db, workspaceId));
  });

  router.patch("/api/settings", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const body = (await readJsonBody(req)) || {};
    const { schemaVersion, ...patch } = body; // schemaVersion is never writable via this route
    const saved = settingsRepo.patch(db, workspaceId, patch);
    auditRepo.record(db, { workspaceId, userId, action: "settings.patch", meta: { fields: Object.keys(patch) } });
    changeBus.emit(workspaceId, { type: "settings" });
    sendJson(res, 200, saved);
  });
}
