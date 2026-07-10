// Settings endpoints (backend-spec.md section 4). PATCH shallow-merges and
// NEVER touches schemaVersion, even if a client sends one (stripped below).
import * as settingsRepo from "../db/settingsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { isValidUserName } from "../lib/validators.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, HttpError } from "../httpUtil.js";

export function registerSettingsRoutes(router, db) {
  router.get("/api/settings", async (req, res) => {
    const { workspaceId } = requireAuth(db, req);
    sendJson(res, 200, settingsRepo.get(db, workspaceId));
  });

  router.patch("/api/settings", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const body = (await readJsonBody(req)) || {};
    const { schemaVersion, ...patch } = body; // schemaVersion is never writable via this route
    // v2 INV-8: userName is 1..8 Unicode code points. Never trust the client
    // even though the UI also enforces this; enforce it server-side too.
    if (patch.userName !== undefined && !isValidUserName(patch.userName)) {
      throw new HttpError(422, "Validation failed.", { problems: ["userName must be 1 to 8 characters"] });
    }
    const saved = settingsRepo.patch(db, workspaceId, patch);
    auditRepo.record(db, { workspaceId, userId, action: "settings.patch", meta: { fields: Object.keys(patch) } });
    changeBus.emit(workspaceId, { type: "settings" });
    sendJson(res, 200, saved);
  });
}
