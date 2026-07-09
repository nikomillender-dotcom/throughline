// Activities repository: the ONLY module that touches the `activities` table.
import { encryptField, decryptField } from "../lib/crypto.js";

function rowToActivity(row) {
  return {
    id: row.id,
    contactId: row.contact_id,
    date: row.date,
    title: row.title,
    prong: row.prong,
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
    createdAt: row.created_at,
    lastModified: row.last_modified,
  };
}

export function get(db, workspaceId, id) {
  const row = db.prepare("SELECT * FROM activities WHERE workspace_id = ? AND id = ?").get(workspaceId, id);
  return row ? rowToActivity(row) : null;
}

export function list(db, workspaceId, filter = {}) {
  const clauses = ["workspace_id = ?"];
  const params = [workspaceId];
  if (filter.quarterKey) {
    clauses.push("quarter_key = ?");
    params.push(filter.quarterKey);
  }
  if (filter.prong) {
    clauses.push("prong = ?");
    params.push(filter.prong);
  }
  if (filter.preEts !== undefined) {
    clauses.push("pre_ets = ?");
    params.push(filter.preEts ? 1 : 0);
  }
  if (filter.contactId) {
    clauses.push("contact_id = ?");
    params.push(filter.contactId);
  }
  const rows = db.prepare(`SELECT * FROM activities WHERE ${clauses.join(" AND ")}`).all(...params);
  const list = rows.map(rowToActivity);
  list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || "").localeCompare(a.createdAt || "")));
  return list;
}

export function upsert(db, workspaceId, a) {
  db.prepare(
    `INSERT INTO activities (
      id, workspace_id, contact_id, date, title, prong, deliverable_code, pre_ets, status,
      partner_types, report_paragraph, paste_target, quarter_key, assignee, source, notes_enc,
      created_at, last_modified
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id, id) DO UPDATE SET
      contact_id=excluded.contact_id, date=excluded.date, title=excluded.title, prong=excluded.prong,
      deliverable_code=excluded.deliverable_code, pre_ets=excluded.pre_ets, status=excluded.status,
      partner_types=excluded.partner_types, report_paragraph=excluded.report_paragraph,
      paste_target=excluded.paste_target, quarter_key=excluded.quarter_key, assignee=excluded.assignee,
      source=excluded.source, notes_enc=excluded.notes_enc, last_modified=excluded.last_modified`
  ).run(
    a.id, workspaceId, a.contactId, a.date, a.title, a.prong, a.deliverableCode, a.preEts ? 1 : 0, a.status,
    JSON.stringify(a.partnerTypes || []), a.reportParagraph || "", a.pasteTarget || "", a.quarterKey,
    a.assignee, a.source, encryptField(a.notes),
    a.createdAt, a.lastModified
  );
  return get(db, workspaceId, a.id);
}

export function listAll(db, workspaceId) {
  const rows = db.prepare("SELECT * FROM activities WHERE workspace_id = ?").all(workspaceId);
  return rows.map(rowToActivity);
}
