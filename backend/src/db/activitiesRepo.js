// Activities repository: the ONLY module that touches the `activities` and
// `activity_contacts` tables. v2: `contactId` (scalar) became `contactIds[]`
// (backend-spec-v2.md section 3), stored as a join table rather than a JSON
// array column (the spec's stated preference: it keeps "attached to this
// contact" and the delete-cascade plain SQL). Every read re-assembles the
// array from the join table; every write replaces the join rows for that
// activity inside the same statement sequence the caller wraps in a
// transaction where atomicity matters (the delete-contact cascade).
import { encryptField, decryptField } from "../lib/crypto.js";

function rowToActivity(db, workspaceId, row) {
  return {
    id: row.id,
    contactIds: listContactIds(db, workspaceId, row.id),
    date: row.date,
    title: row.title,
    prong: row.prong,
    eventTag: row.event_tag || "",
    deliverableCode: row.deliverable_code,
    preEts: !!row.pre_ets,
    status: row.status,
    partnerTypes: JSON.parse(row.partner_types || "[]"),
    reportParagraph: row.report_paragraph || "",
    pasteTarget: row.paste_target || "",
    quarterKey: row.quarter_key,
    assignee: row.assignee,
    source: row.source,
    notes: decryptField(row.notes_enc),
    // v2.1 (B2): promise_enc is a BLOB, field-encrypted exactly like
    // notes_enc, decrypted here at the DTO boundary. promiseDueDate/
    // promiseStatus are plaintext (a date and a closed enum, not PII).
    promise: decryptField(row.promise_enc),
    promiseDueDate: row.promise_due_date,
    promiseStatus: row.promise_status,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    lastModified: row.last_modified,
  };
}

/** Ordered (deterministic) list of contact ids currently attached to one activity. */
export function listContactIds(db, workspaceId, activityId) {
  const rows = db
    .prepare(
      "SELECT contact_id FROM activity_contacts WHERE workspace_id = ? AND activity_id = ? ORDER BY contact_id"
    )
    .all(workspaceId, activityId);
  return rows.map((r) => r.contact_id);
}

function setContactIds(db, workspaceId, activityId, contactIds) {
  db.prepare("DELETE FROM activity_contacts WHERE workspace_id = ? AND activity_id = ?").run(workspaceId, activityId);
  const insert = db.prepare(
    "INSERT INTO activity_contacts (workspace_id, activity_id, contact_id) VALUES (?, ?, ?)"
  );
  for (const contactId of new Set(contactIds || [])) {
    insert.run(workspaceId, activityId, contactId);
  }
}

export function get(db, workspaceId, id) {
  const row = db.prepare("SELECT * FROM activities WHERE workspace_id = ? AND id = ?").get(workspaceId, id);
  return row ? rowToActivity(db, workspaceId, row) : null;
}

/**
 * `filter.contactId` means "attached to this contact" (contactIds includes
 * it), v2 CHANGED semantics (backend-spec-v2.md section 4). `filter.archived`
 * omitted -> non-archived only; true -> archived only.
 */
export function list(db, workspaceId, filter = {}) {
  const clauses = ["a.workspace_id = ?"];
  const params = [workspaceId];
  if (filter.quarterKey) {
    clauses.push("a.quarter_key = ?");
    params.push(filter.quarterKey);
  }
  if (filter.prong) {
    clauses.push("a.prong = ?");
    params.push(filter.prong);
  }
  if (filter.preEts !== undefined) {
    clauses.push("a.pre_ets = ?");
    params.push(filter.preEts ? 1 : 0);
  }
  if (filter.contactId) {
    clauses.push(
      "EXISTS (SELECT 1 FROM activity_contacts ac WHERE ac.workspace_id = a.workspace_id AND ac.activity_id = a.id AND ac.contact_id = ?)"
    );
    params.push(filter.contactId);
  }
  if (filter.archived === true) {
    clauses.push("a.archived_at IS NOT NULL");
  } else {
    // default (omitted, or explicitly false): non-archived only.
    clauses.push("a.archived_at IS NULL");
  }
  const rows = db.prepare(`SELECT a.* FROM activities a WHERE ${clauses.join(" AND ")}`).all(...params);
  const list = rows.map((row) => rowToActivity(db, workspaceId, row));
  list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || "").localeCompare(a.createdAt || "")));
  return list;
}

export function upsert(db, workspaceId, a) {
  db.prepare(
    `INSERT INTO activities (
      id, workspace_id, date, title, prong, event_tag, deliverable_code, pre_ets, status,
      partner_types, report_paragraph, paste_target, quarter_key, assignee, source, notes_enc,
      promise_enc, promise_due_date, promise_status,
      archived_at, created_at, last_modified
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id, id) DO UPDATE SET
      date=excluded.date, title=excluded.title, prong=excluded.prong, event_tag=excluded.event_tag,
      deliverable_code=excluded.deliverable_code, pre_ets=excluded.pre_ets, status=excluded.status,
      partner_types=excluded.partner_types, report_paragraph=excluded.report_paragraph,
      paste_target=excluded.paste_target, quarter_key=excluded.quarter_key, assignee=excluded.assignee,
      source=excluded.source, notes_enc=excluded.notes_enc,
      promise_enc=excluded.promise_enc, promise_due_date=excluded.promise_due_date, promise_status=excluded.promise_status,
      archived_at=excluded.archived_at, last_modified=excluded.last_modified`
  ).run(
    a.id, workspaceId, a.date, a.title, a.prong, a.eventTag || "", a.deliverableCode, a.preEts ? 1 : 0, a.status,
    JSON.stringify(a.partnerTypes || []), a.reportParagraph || "", a.pasteTarget || "", a.quarterKey,
    a.assignee, a.source, encryptField(a.notes),
    encryptField(a.promise), a.promiseDueDate ?? null, a.promiseStatus || "none",
    a.archivedAt || null, a.createdAt, a.lastModified
  );
  setContactIds(db, workspaceId, a.id, a.contactIds);
  return get(db, workspaceId, a.id);
}

/** v2.1 NEW (updateActivityPromise): edits ONLY the promise fields on an
 * existing activity, bumps lastModified, never creates. */
export function updatePromise(db, workspaceId, id, promise, promiseDueDate, promiseStatus, lastModified) {
  db.prepare(
    "UPDATE activities SET promise_enc = ?, promise_due_date = ?, promise_status = ?, last_modified = ? WHERE workspace_id = ? AND id = ?"
  ).run(encryptField(promise), promiseDueDate ?? null, promiseStatus, lastModified, workspaceId, id);
  return get(db, workspaceId, id);
}

/**
 * v2.1 NEW: every non-archived, promiseStatus==='open' activity attached to
 * one contact (INV-9's projection source set). Used by
 * src/services/promiseProjection.js; the caller applies the tie-break
 * (src/lib/promiseRules.js pickOpenPromiseProjection).
 */
export function openPromiseActivitiesForContact(db, workspaceId, contactId) {
  const rows = db
    .prepare(
      `SELECT a.* FROM activities a
       JOIN activity_contacts ac ON ac.workspace_id = a.workspace_id AND ac.activity_id = a.id
       WHERE a.workspace_id = ? AND ac.contact_id = ? AND a.archived_at IS NULL AND a.promise_status = 'open'`
    )
    .all(workspaceId, contactId);
  return rows.map((row) => rowToActivity(db, workspaceId, row));
}

export function listAll(db, workspaceId) {
  const rows = db.prepare("SELECT * FROM activities WHERE workspace_id = ?").all(workspaceId);
  return rows.map((row) => rowToActivity(db, workspaceId, row));
}

/** Bump lastModified only, without touching any other field (used by the
 * contact-delete detach step: "remove id from A.contactIds; bump A.lastModified"). */
export function touchLastModified(db, workspaceId, id, iso) {
  db.prepare("UPDATE activities SET last_modified = ? WHERE workspace_id = ? AND id = ?").run(iso, workspaceId, id);
}

/** v2 NEW: hard delete of one activity, and its join rows. */
export function remove(db, workspaceId, id) {
  db.prepare("DELETE FROM activity_contacts WHERE workspace_id = ? AND activity_id = ?").run(workspaceId, id);
  db.prepare("DELETE FROM activities WHERE workspace_id = ? AND id = ?").run(workspaceId, id);
}

/** v2 NEW: sets or clears archivedAt without touching status (completed/groundwork stays as-is). */
export function setArchivedAt(db, workspaceId, id, archivedAt, lastModified) {
  db.prepare("UPDATE activities SET archived_at = ?, last_modified = ? WHERE workspace_id = ? AND id = ?").run(
    archivedAt, lastModified, workspaceId, id
  );
  return get(db, workspaceId, id);
}

/** v2 NEW (updateActivityNote): edits ONLY notes on an existing activity, bumps lastModified, never creates. */
export function updateNotes(db, workspaceId, id, notes, lastModified) {
  db.prepare("UPDATE activities SET notes_enc = ?, last_modified = ? WHERE workspace_id = ? AND id = ?").run(
    encryptField(notes), lastModified, workspaceId, id
  );
  return get(db, workspaceId, id);
}

// ---- Contact-delete cascade helpers (backend-spec-v2.md section 4, "plan section G") ----

/** Every activity id in this workspace currently attached to `contactId`. */
export function activityIdsAttachedTo(db, workspaceId, contactId) {
  const rows = db
    .prepare("SELECT DISTINCT activity_id FROM activity_contacts WHERE workspace_id = ? AND contact_id = ?")
    .all(workspaceId, contactId);
  return rows.map((r) => r.activity_id);
}

/** Remove one contact id from one activity's contactIds (detach), independent of setContactIds. */
export function detachContact(db, workspaceId, activityId, contactId) {
  db.prepare("DELETE FROM activity_contacts WHERE workspace_id = ? AND activity_id = ? AND contact_id = ?").run(
    workspaceId, activityId, contactId
  );
}

export function countContactIds(db, workspaceId, activityId) {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM activity_contacts WHERE workspace_id = ? AND activity_id = ?")
    .get(workspaceId, activityId);
  return row.n;
}

/**
 * v2 INV-8 referential-integrity scrub (backend-spec-v2.md section 6): after
 * a merge, silently remove any activity_contacts row whose contact_id no
 * longer resolves to a contact in this workspace (a dangling id from a
 * partial export). Never routed to needsFix: this is a silent scrub, not a
 * user-facing fix, per the spec. Returns the number of rows scrubbed
 * (a metric only, no ids/content logged from this).
 */
export function scrubDanglingContactIds(db, workspaceId) {
  const result = db
    .prepare(
      `DELETE FROM activity_contacts
       WHERE workspace_id = ?
         AND contact_id NOT IN (SELECT id FROM contacts WHERE workspace_id = ?)`
    )
    .run(workspaceId, workspaceId);
  return result.changes || 0;
}
