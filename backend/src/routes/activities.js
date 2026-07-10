// Activities endpoints (backend-spec-v2.md section 4). v2 adds: multi-
// partner contactIds[] (replacing the scalar contactId), eventTag, delete,
// archive/restore, and updateActivityNote.
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as contactsRepo from "../db/contactsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { validateActivity, isValidUuid } from "../lib/validators.js";
import { scanRecordForPII } from "../lib/piiGuard.js";
import { quarterKeyFor } from "../lib/quarterUtil.js";
import { nowISO } from "../lib/dateUtil.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, parseQuery, HttpError } from "../httpUtil.js";

/** v2 INV-8: reject a direct write whose contactIds references a partner
 * that does not exist in this workspace. Existence needs DB access, so it
 * is checked here rather than in the pure validators.js. */
function assertContactIdsExist(db, workspaceId, contactIds) {
  if (!contactIds || contactIds.length === 0) return;
  if (!contactsRepo.allExist(db, workspaceId, contactIds)) {
    throw new HttpError(422, "Validation failed.", {
      problems: ["contactIds must reference partners that exist in this workspace"],
    });
  }
}

/** Frederick finding 5 / backend-spec-v2.md section 8: the freehand PII
 * soft-scan is METRIC ONLY. It may record that a flag occurred (here: which
 * FIELD NAME flagged), but must NEVER persist the note text or the matched
 * substring to any log, audit entry, or error report. */
function auditPiiFlagIfAny(db, workspaceId, userId, targetId, record) {
  const flagged = scanRecordForPII(record, ["notes"]);
  if (flagged.length) {
    auditRepo.record(db, { workspaceId, userId, action: "pii.softflag", targetType: "activity", targetId, meta: { fields: flagged } });
  }
}

export function registerActivityRoutes(router, db) {
  router.get("/api/activities", async (req, res, { url }) => {
    const { workspaceId } = requireAuth(db, req);
    const q = parseQuery(url);
    const filter = {
      quarterKey: q.quarterKey || undefined,
      prong: q.prong || undefined,
      preEts: q.preEts !== undefined ? q.preEts === "true" : undefined,
      // v2 CHANGED: contactId now means "attached to this contact" (contactIds includes it).
      contactId: q.contactId || undefined,
      // v2 NEW: omitted -> non-archived only; true -> archived only.
      archived: q.archived !== undefined ? q.archived === "true" : undefined,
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
        contactIds: input.contactIds || [],
        eventTag: input.eventTag || "",
        archivedAt: input.archivedAt ?? null,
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
    assertContactIdsExist(db, workspaceId, record.contactIds);

    const saved = activitiesRepo.upsert(db, workspaceId, record);
    auditRepo.record(db, { workspaceId, userId, action: created ? "activity.create" : "activity.update", targetType: "activity", targetId: saved.id });
    auditPiiFlagIfAny(db, workspaceId, userId, saved.id, saved);
    changeBus.emit(workspaceId, { type: "activities" });
    sendJson(res, created ? 201 : 200, saved);
  });

  // v2 NEW: hard delete of one activity.
  router.delete("/api/activities/:id", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });
    activitiesRepo.remove(db, workspaceId, params.id);
    auditRepo.record(db, { workspaceId, userId, action: "activity.delete", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "activities" });
    res.writeHead(204);
    res.end();
  });

  // v2 NEW: sets archivedAt = now. Does not touch status (completed/groundwork).
  router.post("/api/activities/:id/archive", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });
    const saved = activitiesRepo.setArchivedAt(db, workspaceId, params.id, nowISO(), nowISO());
    auditRepo.record(db, { workspaceId, userId, action: "activity.archive", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "activities" });
    sendJson(res, 200, saved);
  });

  // v2 NEW: clears archivedAt.
  router.post("/api/activities/:id/restore", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });
    const saved = activitiesRepo.setArchivedAt(db, workspaceId, params.id, null, nowISO());
    auditRepo.record(db, { workspaceId, userId, action: "activity.restore", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "activities" });
    sendJson(res, 200, saved);
  });

  // v2 NEW: edits ONLY notes on the EXISTING activity, bumps lastModified,
  // never creates. Runs the freehand PII soft-scan (metric only, see
  // auditPiiFlagIfAny above); never blocks the write regardless of result.
  router.patch("/api/activities/:id/note", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });
    const body = (await readJsonBody(req)) || {};
    if (typeof body.notes !== "string") {
      throw new HttpError(422, "Validation failed.", { problems: ["notes must be a string"] });
    }
    const saved = activitiesRepo.updateNotes(db, workspaceId, params.id, body.notes, nowISO());
    auditRepo.record(db, { workspaceId, userId, action: "activity.note.update", targetType: "activity", targetId: params.id });
    auditPiiFlagIfAny(db, workspaceId, userId, saved.id, saved);
    changeBus.emit(workspaceId, { type: "activities" });
    sendJson(res, 200, saved);
  });
}
