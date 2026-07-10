// Activities endpoints (backend-spec-v2.md section 4, extended by
// backend-spec-v2.1.md section 2). v2 adds: multi-partner contactIds[]
// (replacing the scalar contactId), eventTag, delete, archive/restore, and
// updateActivityNote. v2.1 adds: the promise fields on saveActivity, the new
// updateActivityPromise endpoint, and the promise-projection recompute after
// every promise-bearing write.
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as contactsRepo from "../db/contactsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { recomputePromiseProjection } from "../services/promiseProjection.js";
import { validateActivity, validatePromiseTriplet, enforceInv9, isValidUuid } from "../lib/validators.js";
import { scanRecordForPII } from "../lib/piiGuard.js";
import { quarterKeyFor } from "../lib/quarterUtil.js";
import { nowISO } from "../lib/dateUtil.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, parseQuery, HttpError } from "../httpUtil.js";

// v2.1: "promise" joins "notes" as a freehand, PII-guarded field (section 2:
// "Run the freehand PII soft-scan over promise on saveActivity too").
const PII_SCAN_FIELDS = ["notes", "promise"];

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

/** Frederick finding 5 / backend-spec-v2.md section 8, extended by
 * backend-spec-v2.1.md section 2/6 to cover promise: the freehand PII
 * soft-scan is METRIC ONLY. It may record that a flag occurred (here: which
 * FIELD NAME flagged), but must NEVER persist the note/promise text or the
 * matched substring to any log, audit entry, or error report. */
function auditPiiFlagIfAny(db, workspaceId, userId, targetId, record) {
  const flagged = scanRecordForPII(record, PII_SCAN_FIELDS);
  if (flagged.length) {
    auditRepo.record(db, { workspaceId, userId, action: "pii.softflag", targetType: "activity", targetId, meta: { fields: flagged } });
  }
}

/** Recomputes the promise projection for every contact id in the set,
 * skipping falsy/duplicate entries. Caller must already be inside a
 * transaction (section 3: "same DB transaction as the activity write"). */
function reprojectContacts(db, workspaceId, contactIds) {
  for (const contactId of new Set((contactIds || []).filter(Boolean))) {
    recomputePromiseProjection(db, workspaceId, contactId);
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

  // saveActivity. v2.1: carries promise/promiseDueDate/promiseStatus,
  // enforces INV-9 (enforceInv9 applied before validate), and after the
  // write recomputes the promise projection for every AFFECTED partner (the
  // union of the old and new contactIds sets, in case attachment changed),
  // in the same transaction as the upsert.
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
        promise: input.promise ?? "",
        promiseDueDate: input.promiseDueDate ?? null,
        promiseStatus: input.promiseStatus ?? "none",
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
    record = enforceInv9(record);

    const problems = validateActivity(record);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });
    assertContactIdsExist(db, workspaceId, record.contactIds);

    let saved;
    db.exec("BEGIN");
    try {
      saved = activitiesRepo.upsert(db, workspaceId, record);
      reprojectContacts(db, workspaceId, [...(existing?.contactIds || []), ...(record.contactIds || [])]);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: created ? "activity.create" : "activity.update", targetType: "activity", targetId: saved.id });
    auditPiiFlagIfAny(db, workspaceId, userId, saved.id, saved);
    // "all", not "activities": the projection recompute above may also have
    // changed one or more contacts (W6, the SSE self-echo must carry the
    // server-projected contact.promise as authoritative).
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, created ? 201 : 200, saved);
  });

  // v2 NEW: hard delete of one activity. v2.1: recomputes the promise
  // projection for every partner that WAS attached (captured before the
  // delete, since the join rows are gone afterward).
  router.delete("/api/activities/:id", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });

    db.exec("BEGIN");
    try {
      activitiesRepo.remove(db, workspaceId, params.id);
      reprojectContacts(db, workspaceId, existing.contactIds);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: "activity.delete", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "all" });
    res.writeHead(204);
    res.end();
  });

  // v2 NEW: sets archivedAt = now. Does not touch status (completed/
  // groundwork). v2.1: recomputes the projection for every attached
  // partner (an archived open promise leaves the projection, INV-9).
  router.post("/api/activities/:id/archive", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });

    let saved;
    db.exec("BEGIN");
    try {
      saved = activitiesRepo.setArchivedAt(db, workspaceId, params.id, nowISO(), nowISO());
      reprojectContacts(db, workspaceId, existing.contactIds);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: "activity.archive", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, saved);
  });

  // v2 NEW: clears archivedAt. v2.1: recomputes the projection for every
  // attached partner (a restored open promise rejoins the projection).
  router.post("/api/activities/:id/restore", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });

    let saved;
    db.exec("BEGIN");
    try {
      saved = activitiesRepo.setArchivedAt(db, workspaceId, params.id, null, nowISO());
      reprojectContacts(db, workspaceId, existing.contactIds);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: "activity.restore", targetType: "activity", targetId: params.id });
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, saved);
  });

  // v2 NEW: edits ONLY notes on the EXISTING activity, bumps lastModified,
  // never creates. Runs the freehand PII soft-scan (metric only, see
  // auditPiiFlagIfAny above); never blocks the write regardless of result.
  // Notes never feed the promise projection, so no recompute here.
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

  // v2.1 NEW (updateActivityPromise): edits ONLY the promise fields on the
  // EXISTING activity, bumps lastModified, never creates. Enforces INV-9
  // (S7: emptying the promise text forces promiseStatus="none"/
  // promiseDueDate=null in the same save). Runs the freehand PII soft-scan
  // on promise (metric only); recomputes the promise projection for every
  // attached partner in the same transaction as the write (S3: a partner's
  // card and nextFollowUpDate must never read a half-updated projection).
  router.patch("/api/activities/:id/promise", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = activitiesRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Activity not found." });
    const body = (await readJsonBody(req)) || {};
    if (typeof body.promise !== "string") {
      throw new HttpError(422, "Validation failed.", { problems: ["promise must be a string"] });
    }

    const candidate = enforceInv9({
      promise: body.promise,
      promiseDueDate: body.promiseDueDate !== undefined ? body.promiseDueDate : null,
      promiseStatus: body.promiseStatus !== undefined ? body.promiseStatus : "none",
    });
    const problems = validatePromiseTriplet(candidate);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });

    const now = nowISO();
    let saved;
    db.exec("BEGIN");
    try {
      saved = activitiesRepo.updatePromise(db, workspaceId, params.id, candidate.promise, candidate.promiseDueDate, candidate.promiseStatus, now);
      reprojectContacts(db, workspaceId, existing.contactIds);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, { workspaceId, userId, action: "activity.promise.update", targetType: "activity", targetId: params.id });
    auditPiiFlagIfAny(db, workspaceId, userId, saved.id, saved);
    changeBus.emit(workspaceId, { type: "all" });
    sendJson(res, 200, saved);
  });
}
