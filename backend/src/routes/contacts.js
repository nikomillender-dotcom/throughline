// Contacts endpoints (backend-spec.md section 4). Every handler resolves
// workspaceId from the session (requireAuth), never from the client, and
// every repo call is scoped by that workspaceId (Fix A1). :id from the URL
// is authoritative for PUT (a client-supplied body.id is ignored if present,
// closing off any id-swap surface at the one place it could matter).
import * as contactsRepo from "../db/contactsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import * as changeBus from "../services/changeBus.js";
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
      if (record.nextFollowUpDate !== existing.nextFollowUpDate) {
        record.icsSequence = (existing.icsSequence || 0) + 1;
        record.calendarDirty = true;
      }
      created = false;
    }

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
}
