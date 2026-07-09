// Activities endpoints (backend-spec.md section 4).
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { validateActivity, isValidUuid } from "../lib/validators.js";
import { scanRecordForPII } from "../lib/piiGuard.js";
import { quarterKeyFor } from "../lib/quarterUtil.js";
import { nowISO } from "../lib/dateUtil.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, parseQuery, HttpError } from "../httpUtil.js";

export function registerActivityRoutes(router, db) {
  router.get("/api/activities", async (req, res, { url }) => {
    const { workspaceId } = requireAuth(db, req);
    const q = parseQuery(url);
    const filter = {
      quarterKey: q.quarterKey || undefined,
      prong: q.prong || undefined,
      preEts: q.preEts !== undefined ? q.preEts === "true" : undefined,
      contactId: q.contactId || undefined,
    };
    sendJson(res, 200, activitiesRepo.list(db, workspaceId, filter));
  });

  router.put("/api/activities/:id", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    if (!isValidUuid(params.id)) throw new HttpError(400, "id must be a well-formed UUID v4.");
    const input = (await readJsonBody(req)) || {};
    const now = nowISO();
    const existing = activitiesRepo.get(db, workspaceId, params.id);

    let record;
    let created;
    if (!existing) {
      record = {
        ...input,
        id: params.id,
        quarterKey: quarterKeyFor(input.date),
        createdAt: now,
        lastModified: now,
      };
      created = true;
    } else {
      record = {
        ...existing,
        ...input,
        id: existing.id,
        createdAt: existing.createdAt,
        quarterKey: quarterKeyFor(input.date || existing.date),
        lastModified: now,
      };
      created = false;
    }

    const problems = validateActivity(record);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });

    const saved = activitiesRepo.upsert(db, workspaceId, record);
    auditRepo.record(db, { workspaceId, userId, action: created ? "activity.create" : "activity.update", targetType: "activity", targetId: saved.id });
    const flagged = scanRecordForPII(saved, ["notes"]);
    if (flagged.length) {
      auditRepo.record(db, { workspaceId, userId, action: "pii.softflag", targetType: "activity", targetId: saved.id, meta: { fields: flagged } });
    }
    changeBus.emit(workspaceId, { type: "activities" });
    sendJson(res, created ? 201 : 200, saved);
  });
}
