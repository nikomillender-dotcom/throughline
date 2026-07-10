// Contacts repository: the ONLY module that touches the `contacts` table.
// Handles the row <-> contract-shaped object mapping, including transparent
// field-level encrypt/decrypt of the PII columns (section 8.3).
import { encryptField, decryptField } from "../lib/crypto.js";

function rowToContact(row) {
  return {
    id: row.id,
    org: row.org,
    contactName: decryptField(row.contact_name_enc),
    jobTitle: row.job_title || "",
    email: decryptField(row.email_enc),
    phone: decryptField(row.phone_enc),
    prong: row.prong,
    stage: row.stage,
    eventTag: row.event_tag || "",
    lastContactDate: row.last_contact_date,
    promise: decryptField(row.promise_enc),
    promiseDueDate: row.promise_due_date,
    nextFollowUpDate: row.next_follow_up_date,
    nextActionText: row.next_action_text || "",
    assignee: row.assignee,
    notes: decryptField(row.notes_enc),
    status: row.status,
    archivedReason: row.archived_reason || "",
    archivedAt: row.archived_at,
    sequenceId: row.sequence_id,
    sequenceStep: row.sequence_step,
    cadenceOverrideDays: row.cadence_override_days,
    icsSequence: row.ics_sequence,
    calendarDirty: !!row.calendar_dirty,
    createdAt: row.created_at,
    lastModified: row.last_modified,
  };
}

export function get(db, workspaceId, id) {
  const row = db
    .prepare("SELECT * FROM contacts WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, id);
  return row ? rowToContact(row) : null;
}

export function list(db, workspaceId, filter = {}) {
  const status = filter.status !== undefined ? filter.status : "active";
  const clauses = ["workspace_id = ?"];
  const params = [workspaceId];
  if (status) {
    clauses.push("status = ?");
    params.push(status);
  }
  if (filter.prong) {
    clauses.push("prong = ?");
    params.push(filter.prong);
  }
  if (filter.assignee) {
    clauses.push("assignee = ?");
    params.push(filter.assignee);
  }
  if (filter.stage) {
    clauses.push("stage = ?");
    params.push(filter.stage);
  }
  if (filter.eventTag) {
    // v2 NEW: filter partners by the event they were met at (exact match).
    clauses.push("event_tag = ?");
    params.push(filter.eventTag);
  }
  if (filter.dueOnOrBefore) {
    clauses.push("next_follow_up_date IS NOT NULL AND next_follow_up_date <= ?");
    params.push(filter.dueOnOrBefore);
  }
  const rows = db
    .prepare(`SELECT * FROM contacts WHERE ${clauses.join(" AND ")}`)
    .all(...params);
  let list = rows.map(rowToContact);
  // contactName is encrypted at rest, so "search" (org + contactName) is
  // applied post-decrypt, in application code, same as the front end does
  // over its plaintext in-memory array.
  if (filter.search) {
    const q = filter.search.toLowerCase();
    list = list.filter(
      (c) => c.org.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => {
    const ad = a.nextFollowUpDate || "9999-99-99";
    const bd = b.nextFollowUpDate || "9999-99-99";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return a.org.localeCompare(b.org);
  });
  return list;
}

/** Upsert the full row for a contact already validated by the caller (INSERT OR REPLACE keyed by (workspace_id, id), i.e. Fix A1). */
export function upsert(db, workspaceId, c) {
  db.prepare(
    `INSERT INTO contacts (
      id, workspace_id, org, contact_name_enc, job_title, email_enc, phone_enc, prong, stage,
      event_tag, last_contact_date, promise_enc, promise_due_date, next_follow_up_date,
      next_action_text, assignee, notes_enc, status, archived_reason, archived_at,
      sequence_id, sequence_step, cadence_override_days, ics_sequence, calendar_dirty,
      created_at, last_modified
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?
    )
    ON CONFLICT(workspace_id, id) DO UPDATE SET
      org=excluded.org, contact_name_enc=excluded.contact_name_enc, job_title=excluded.job_title,
      email_enc=excluded.email_enc, phone_enc=excluded.phone_enc, prong=excluded.prong, stage=excluded.stage,
      event_tag=excluded.event_tag, last_contact_date=excluded.last_contact_date, promise_enc=excluded.promise_enc,
      promise_due_date=excluded.promise_due_date, next_follow_up_date=excluded.next_follow_up_date,
      next_action_text=excluded.next_action_text, assignee=excluded.assignee, notes_enc=excluded.notes_enc,
      status=excluded.status, archived_reason=excluded.archived_reason, archived_at=excluded.archived_at,
      sequence_id=excluded.sequence_id, sequence_step=excluded.sequence_step,
      cadence_override_days=excluded.cadence_override_days, ics_sequence=excluded.ics_sequence,
      calendar_dirty=excluded.calendar_dirty, last_modified=excluded.last_modified`
  ).run(
    c.id, workspaceId, c.org, encryptField(c.contactName), c.jobTitle || "", encryptField(c.email), encryptField(c.phone),
    c.prong, c.stage, c.eventTag || "",
    c.lastContactDate, encryptField(c.promise), c.promiseDueDate, c.nextFollowUpDate,
    c.nextActionText || "", c.assignee, encryptField(c.notes), c.status, c.archivedReason || "", c.archivedAt,
    c.sequenceId, c.sequenceStep, c.cadenceOverrideDays, c.icsSequence || 0, c.calendarDirty ? 1 : 0,
    c.createdAt, c.lastModified
  );
  return get(db, workspaceId, c.id);
}

export function listAll(db, workspaceId) {
  const rows = db.prepare("SELECT * FROM contacts WHERE workspace_id = ?").all(workspaceId);
  return rows.map(rowToContact);
}

/**
 * v2.1 NEW: the promise projection's SOLE write path (backend-spec-v2.1.md
 * section 3). Applies exactly the five projection-owned fields
 * (promise/promiseDueDate/nextFollowUpDate/icsSequence/calendarDirty) plus
 * lastModified, via a direct UPDATE rather than the general-purpose
 * upsert(), so this function can never accidentally also carry an
 * unvalidated client-supplied field through. Called only from
 * src/services/promiseProjection.js, always inside the same transaction as
 * the activity write that triggered the recompute.
 */
export function applyPromiseProjection(db, workspaceId, id, { promise, promiseDueDate, nextFollowUpDate, icsSequence, calendarDirty, lastModified }) {
  db.prepare(
    `UPDATE contacts SET promise_enc = ?, promise_due_date = ?, next_follow_up_date = ?,
      ics_sequence = ?, calendar_dirty = ?, last_modified = ?
     WHERE workspace_id = ? AND id = ?`
  ).run(
    encryptField(promise), promiseDueDate ?? null, nextFollowUpDate,
    icsSequence || 0, calendarDirty ? 1 : 0, lastModified,
    workspaceId, id
  );
  return get(db, workspaceId, id);
}

/** Hard delete (v2 NEW). Caller (routes/contacts.js) is responsible for the
 * detach-vs-delete activity cascade BEFORE calling this, in the same
 * transaction. */
export function remove(db, workspaceId, id) {
  db.prepare("DELETE FROM contacts WHERE workspace_id = ? AND id = ?").run(workspaceId, id);
}

/** v2 NEW (INV-8): true only if every id in `ids` resolves to an existing
 * contact in this workspace. Used to reject a direct activity write whose
 * contactIds references a partner that does not exist. */
export function allExist(db, workspaceId, ids) {
  if (!ids || ids.length === 0) return true;
  const placeholders = ids.map(() => "?").join(",");
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM contacts WHERE workspace_id = ? AND id IN (${placeholders})`)
    .get(workspaceId, ...ids);
  return row.n === new Set(ids).size;
}
