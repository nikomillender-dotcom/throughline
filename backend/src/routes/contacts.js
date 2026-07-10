// Contacts endpoints (backend-spec.md section 4). Every handler resolves
// workspaceId from the session (requireAuth), never from the client, and
// every repo call is scoped by that workspaceId (Fix A1). :id from the URL
// is authoritative for PUT (a client-supplied body.id is ignored if present,
// closing off any id-swap surface at the one place it could matter).
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
import { recomputePromiseProjection } from "../services/promiseProjection.js";
import { bumpIfChanged } from "../lib/calendarSequence.js";
import { validateContact, isValidUuid } from "../lib/validators.js";
import { scanRecordForPII } from "../lib/piiGuard.js";
import { nowISO } from "../lib/dateUtil.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, readJsonBody, parseQuery, HttpError } from "../httpUtil.js";

const PII_SCAN_FIELDS = ["promise", "notes"];

function auditPiiFlag(db, workspaceId, userId, kind, id, record) {
  const flagged = scanRecordForPII(record, PII_SCAN_FIELDS);
  if (flagged.length) {
    auditRepo.record(db, { workspaceId, userId, action: "pii.softflag", targetType: kind, targetId: id, meta: { fields: flagged } });
  }
}

export function registerContactRoutes(router, db) {
  router.get("/api/contacts", async (req, res, { url }) => {
    const { workspaceId } = requireAuth(db, req);
    const q = parseQuery(url);
    const filter = {
      status: q.status !== undefined ? q.status : undefined,
      prong: q.prong || undefined,
      assignee: q.assignee || undefined,
      stage: q.stage || undefined,
      eventTag: q.eventTag || undefined,
      dueOnOrBefore: q.dueOnOrBefore || undefined,
      search: q.search || undefined,
    };
    sendJson(res, 200, contactsRepo.list(db, workspaceId, filter));
  });

  router.get("/api/contacts/:id", async (req, res, { params }) => {
    const { workspaceId } = requireAuth(db, req);
    const c = contactsRepo.get(db, workspaceId, params.id);
    if (!c) return sendJson(res, 404, { error: "Partner not found." });
    sendJson(res, 200, c);
  });

  router.put("/api/contacts/:id", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    if (!isValidUuid(params.id)) throw new HttpError(400, "id must be a well-formed UUID v4.");
    const input = (await readJsonBody(req)) || {};
    const now = nowISO();
    const existing = contactsRepo.get(db, workspaceId, params.id);

    let record;
    let created;
    if (!existing) {
      record = {
        ...input,
        id: params.id,
        status: input.status || "active",
        archivedReason: input.archivedReason || "",
        archivedAt: input.archivedAt || null,
        icsSequence: 0,
        calendarDirty: input.calendarDirty ?? true,
        createdAt: now,
        lastModified: now,
      };
      created = true;
    } else {
      record = { ...existing, ...input, id: existing.id, createdAt: existing.createdAt, lastModified: now };
      const bump = bumpIfChanged(existing.nextFollowUpDate, existing.icsSequence, record.nextFollowUpDate);
      if (bump.changed) {
        record.icsSequence = bump.icsSequence;
        record.calendarDirty = true;
      }
      created = false;
    }

    // v2.1 (section 3): contact.promise/promiseDueDate are a
    // SERVER-MAINTAINED PROJECTION from v2.1 on, no longer client-writable.
    // Reject any direct client attempt to set them: ignore whatever the
    // client sent and let the projection own the value (a fresh create
    // starts empty; an update keeps whatever the projection last computed).
    // This is the server-side echo of the v2 "assignee is data not
    // permission" discipline.
    record.promise = existing ? existing.promise : "";
    record.promiseDueDate = existing ? existing.promiseDueDate : null;

    const problems = validateContact(record);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });

    const saved = contactsRepo.upsert(db, workspaceId, record);
    auditRepo.record(db, { workspaceId, userId, action: created ? "contact.create" : "contact.update", targetType: "contact", targetId: saved.id });
    auditPiiFlag(db, workspaceId, userId, "contact", saved.id, saved);
    changeBus.emit(workspaceId, { type: "contacts" });
    sendJson(res, created ? 201 : 200, saved);
  });

  router.post("/api/contacts/:id/archive", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const body = (await readJsonBody(req)) || {};
    const reason = body.reason;
    if (!reason || String(reason).trim() === "") {
      throw new HttpError(422, "Archiving a partner requires a reason.", { problems: ["archiving a partner requires a reason"] });
    }
    const existing = contactsRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Partner not found." });
    const record = { ...existing, status: "archived", archivedReason: reason, archivedAt: nowISO(), lastModified: nowISO() };
    const problems = validateContact(record);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });
    const saved = contactsRepo.upsert(db, workspaceId, record);
    auditRepo.record(db, { workspaceId, userId, action: "contact.archive", targetType: "contact", targetId: saved.id, meta: { reason } });
    changeBus.emit(workspaceId, { type: "contacts" });
    sendJson(res, 200, saved);
  });

  router.post("/api/contacts/:id/restore", async (req, res, { params }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const body = (await readJsonBody(req)) || {};
    const nextFollowUpDate = body.nextFollowUpDate;
    if (!nextFollowUpDate) {
      throw new HttpError(422, "Restoring a partner requires a next follow-up date.", { problems: ["restoring a partner requires a next follow-up date"] });
    }
    const existing = contactsRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Partner not found." });
    const record = {
      ...existing,
      status: "active",
      archivedReason: "",
      archivedAt: null,
      nextFollowUpDate,
      icsSequence: (existing.icsSequence || 0) + 1,
      calendarDirty: true,
      lastModified: nowISO(),
    };
    const problems = validateContact(record);
    if (problems.length) throw new HttpError(422, "Validation failed.", { problems });
    const saved = contactsRepo.upsert(db, workspaceId, record);
    auditRepo.record(db, { workspaceId, userId, action: "contact.restore", targetType: "contact", targetId: saved.id });
    changeBus.emit(workspaceId, { type: "contacts" });
    sendJson(res, 200, saved);
  });

  // v2 NEW (section 4, "plan section G"): hard delete of a contact, ALWAYS
  // scrubbing this id from every activity's contactIds in the workspace, in
  // ONE transaction. `activities=detach` (default) keeps every activity,
  // solely-attached ones becoming contactIds: []. `activities=delete` ALSO
  // deletes activities whose contactIds becomes empty as a RESULT of this
  // delete (they were solely attached to this contact); an activity still
  // attached to other partners is ALWAYS detached, never destroyed,
  // regardless of mode.
  router.delete("/api/contacts/:id", async (req, res, { params, url }) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const existing = contactsRepo.get(db, workspaceId, params.id);
    if (!existing) return sendJson(res, 404, { error: "Partner not found." });

    const q = parseQuery(url);
    const mode = q.activities === "delete" ? "delete" : "detach";
    const now = nowISO();
    const affectedActivityIds = activitiesRepo.activityIdsAttachedTo(db, workspaceId, params.id);

    // v2.1 (section 2): "recomputes the promise projection of any affected
    // partner". Gather every OTHER contact sharing one of these activities
    // BEFORE the detach/delete loop mutates the join table (a partner still
    // attached to a merely-detached activity is unaffected in practice,
    // since the activity's own promise fields are untouched by a detach, but
    // this is recomputed anyway per the contract, and cheaply guards any
    // future change to the cascade that DOES mutate a shared activity).
    const otherContactIds = new Set();
    for (const activityId of affectedActivityIds) {
      for (const cid of activitiesRepo.listContactIds(db, workspaceId, activityId)) {
        if (cid !== params.id) otherContactIds.add(cid);
      }
    }

    let activitiesDetached = 0;
    let activitiesDeleted = 0;

    db.exec("BEGIN");
    try {
      for (const activityId of affectedActivityIds) {
        activitiesRepo.detachContact(db, workspaceId, activityId, params.id);
        const remaining = activitiesRepo.countContactIds(db, workspaceId, activityId);
        if (mode === "delete" && remaining === 0) {
          // Solely attached to the deleted contact, AND the caller explicitly
          // asked for cascade delete: gone. Never reached for an activity
          // still attached to another partner (remaining > 0 keeps it).
          activitiesRepo.remove(db, workspaceId, activityId);
          activitiesDeleted += 1;
        } else {
          activitiesRepo.touchLastModified(db, workspaceId, activityId, now);
          activitiesDetached += 1;
        }
      }
      contactsRepo.remove(db, workspaceId, params.id);
      for (const cid of otherContactIds) {
        recomputePromiseProjection(db, workspaceId, cid);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    auditRepo.record(db, {
      workspaceId, userId, action: "contact.delete", targetType: "contact", targetId: params.id,
      meta: { mode, activitiesDetached, activitiesDeleted },
    });
    changeBus.emit(workspaceId, { type: "all" }); // contacts + activities both moved
    res.writeHead(204);
    res.end();
  });
}
