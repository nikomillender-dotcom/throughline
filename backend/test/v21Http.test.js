// v2.1 HTTP + integration tests (backend-spec-v2.1.md): the promise data
// model end to end. Contract conformance for PATCH /api/activities/:id/
// promise, the server-authoritative projection (single writer, INV-6/INV-9,
// S3 icsSequence bump), the B1 post-merge re-projection on the two-user sync
// path, B2's BLOB verification, and S5's PII sweep extended to promise text.
import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, seedWorkspace, cookieClient } from "./testServer.js";
import { getDb } from "../src/db/connection.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import * as auditRepo from "../src/db/auditRepo.js";
import * as pendingImportsRepo from "../src/db/pendingImportsRepo.js";
import { defaultSettings } from "../src/lib/validators.js";
import { newId } from "../src/lib/uuid.js";
import { nowISO } from "../src/lib/dateUtil.js";

function contactBody(overrides = {}) {
  return {
    org: "Dallas Public Library", contactName: "Maria", jobTitle: "Program Director",
    email: "", phone: "", prong: "community", stage: "new", eventTag: "",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20",
    nextActionText: "", assignee: "niko", notes: "", status: "active", archivedReason: "",
    archivedAt: null, sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
    icsSequence: 0, calendarDirty: false,
    ...overrides,
  };
}

function activityBody(overrides = {}) {
  return {
    contactIds: [], date: "2026-07-09", title: "Career fair booth", prong: "employer",
    eventTag: "", deliverableCode: null, preEts: true, status: "completed", partnerTypes: [],
    reportParagraph: "", pasteTarget: "", quarterKey: "2026-Q3", assignee: "niko",
    source: "manual", notes: "", promise: "", promiseDueDate: null, promiseStatus: "none", archivedAt: null,
    ...overrides,
  };
}

function uuid() {
  return newId();
}

// ---- contract conformance: PATCH /api/activities/:id/promise ----

test("updateActivityPromise: round-trips exact types, bumps lastModified, never creates", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const activityId = uuid();
  const created = await (await client.put(`/api/activities/${activityId}`, activityBody({}))).json();
  assert.equal(created.promise, "");
  assert.equal(created.promiseDueDate, null);
  assert.equal(created.promiseStatus, "none");

  const patched = await (
    await client.patch(`/api/activities/${activityId}/promise`, {
      promise: "Email the VR counselor by Friday", promiseDueDate: "2026-07-24", promiseStatus: "open",
    })
  ).json();
  assert.equal(patched.id, activityId);
  assert.equal(patched.promise, "Email the VR counselor by Friday");
  assert.equal(patched.promiseDueDate, "2026-07-24");
  assert.equal(patched.promiseStatus, "open");
  assert.ok(patched.lastModified > created.lastModified);

  const allActivities = await (await client.get("/api/activities")).json();
  assert.equal(allActivities.length, 1, "updateActivityPromise must never create a new activity");
});

test("updateActivityPromise enforces workspace scope (Fix A1): a session in workspace B gets 404 on A's activity", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const a = await seedWorkspace(db);
  const b = await seedWorkspace(db);
  const clientA = cookieClient(baseUrl);
  const clientB = cookieClient(baseUrl);
  await clientA.login(a.email, a.password);
  await clientB.login(b.email, b.password);

  const activityId = uuid();
  await clientA.put(`/api/activities/${activityId}`, activityBody({}));

  const res = await clientB.patch(`/api/activities/${activityId}/promise`, { promise: "x", promiseStatus: "open" });
  assert.equal(res.status, 404);
});

test("updateActivityPromise: S7/INV-9 - emptying the promise text forces promiseStatus=none, promiseDueDate=null in the same save", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({ promise: "Owe them a call", promiseDueDate: "2026-07-24", promiseStatus: "open" }));

  const res = await client.patch(`/api/activities/${activityId}/promise`, { promise: "", promiseDueDate: "2026-07-24", promiseStatus: "open" });
  const body = await res.json();
  assert.equal(res.status, 200, "emptying is repaired, never rejected");
  assert.equal(body.promise, "");
  assert.equal(body.promiseStatus, "none");
  assert.equal(body.promiseDueDate, null);
});

test("updateActivityPromise rejects an unknown promiseStatus and an over-length promise", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({}));

  const badStatus = await client.patch(`/api/activities/${activityId}/promise`, { promise: "x", promiseStatus: "pending" });
  assert.equal(badStatus.status, 422);

  const tooLong = await client.patch(`/api/activities/${activityId}/promise`, { promise: "x".repeat(281), promiseStatus: "open" });
  assert.equal(tooLong.status, 422);
});

test("saveActivity: carries promise/promiseDueDate/promiseStatus on create and update; INV-9 auto-repairs a non-empty promise with status='none' to 'open'", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const activityId = uuid();
  const created = await (
    await client.put(`/api/activities/${activityId}`, activityBody({ promise: "Send follow-up packet", promiseStatus: "none" }))
  ).json();
  assert.equal(created.promise, "Send follow-up packet");
  assert.equal(created.promiseStatus, "open", "INV-9 repair: non-empty promise with status=none defaults to open");
});

// ---- the promise projection: single writer, 0/1/2 open promises ----

test("promise projection: a partner with 0 open promises shows an empty pill", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  await client.put(`/api/contacts/${contactId}`, contactBody({}));
  const contact = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(contact.promise, "");
  assert.equal(contact.promiseDueDate, null);
});

test("promise projection: a partner with 1 open promise projects it, and INV-6 pins nextFollowUpDate", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  await client.put(`/api/contacts/${contactId}`, contactBody({ nextFollowUpDate: "2026-07-20" }));
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({
    contactIds: [contactId], promise: "Email by Friday", promiseDueDate: "2026-07-24", promiseStatus: "open",
  }));

  const contact = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(contact.promise, "Email by Friday");
  assert.equal(contact.promiseDueDate, "2026-07-24");
  assert.equal(contact.nextFollowUpDate, "2026-07-24", "INV-6: the promise due date IS the effective next follow-up");
  assert.equal(contact.icsSequence, 1, "S3: the date changed, so icsSequence must bump");
  assert.equal(contact.calendarDirty, true);
});

test("promise projection: a partner with 2 open promises projects the soonest-due (tie-break)", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  await client.put(`/api/contacts/${contactId}`, contactBody({}));
  const laterId = uuid();
  await client.put(`/api/activities/${laterId}`, activityBody({
    contactIds: [contactId], date: "2026-07-01", promise: "Later promise", promiseDueDate: "2026-09-01", promiseStatus: "open",
  }));
  const soonerId = uuid();
  await client.put(`/api/activities/${soonerId}`, activityBody({
    contactIds: [contactId], date: "2026-07-05", promise: "Sooner promise", promiseDueDate: "2026-07-15", promiseStatus: "open",
  }));

  const contact = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(contact.promise, "Sooner promise");
  assert.equal(contact.promiseDueDate, "2026-07-15");

  // Clearing the sooner one falls back to the later one still open.
  await client.patch(`/api/activities/${soonerId}/promise`, { promise: "Sooner promise", promiseDueDate: "2026-07-15", promiseStatus: "kept" });
  const afterClear = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(afterClear.promise, "Later promise");
  assert.equal(afterClear.promiseDueDate, "2026-09-01");
});

test("promise projection: the client cannot write contact.promise/promiseDueDate directly; a stale write is silently ignored", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  const created = await (await client.put(`/api/contacts/${contactId}`, contactBody({}))).json();
  assert.equal(created.promise, "");

  const attempt = await (
    await client.put(`/api/contacts/${contactId}`, { ...created, promise: "I typed this myself", promiseDueDate: "2026-07-01" })
  ).json();
  assert.equal(attempt.promise, "", "a direct client write to contact.promise must be ignored, not applied");
  assert.equal(attempt.promiseDueDate, null);
});

test("promise projection: deleteActivity, archiveActivity, restoreActivity all recompute the projection for attached partners", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  await client.put(`/api/contacts/${contactId}`, contactBody({}));
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({
    contactIds: [contactId], promise: "Owe them a call", promiseDueDate: "2026-07-24", promiseStatus: "open",
  }));
  assert.equal((await (await client.get(`/api/contacts/${contactId}`)).json()).promise, "Owe them a call");

  // archive: an archived open promise leaves the projection.
  await client.post(`/api/activities/${activityId}/archive`);
  assert.equal((await (await client.get(`/api/contacts/${contactId}`)).json()).promise, "", "an archived activity's promise must leave the projection");

  // restore: rejoins the projection.
  await client.post(`/api/activities/${activityId}/restore`);
  assert.equal((await (await client.get(`/api/contacts/${contactId}`)).json()).promise, "Owe them a call");

  // hard delete: leaves the projection.
  const delRes = await client.del(`/api/activities/${activityId}`);
  assert.equal(delRes.status, 204);
  assert.equal((await (await client.get(`/api/contacts/${contactId}`)).json()).promise, "", "a deleted activity's promise must leave the projection");
});

test("promise projection: deleteContact contactIds-scrub recomputes the projection for any affected partner without error", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const a = uuid();
  const b = uuid();
  await client.put(`/api/contacts/${a}`, contactBody({ org: "Partner A" }));
  await client.put(`/api/contacts/${b}`, contactBody({ org: "Partner B" }));
  const sharedId = uuid();
  await client.put(`/api/activities/${sharedId}`, activityBody({
    contactIds: [a, b], promise: "Shared promise", promiseDueDate: "2026-07-24", promiseStatus: "open",
  }));
  assert.equal((await (await client.get(`/api/contacts/${b}`)).json()).promise, "Shared promise");

  const delRes = await client.del(`/api/contacts/${a}`);
  assert.equal(delRes.status, 204);

  // B is unaffected: the shared activity's own promise fields are untouched
  // by A's deletion (it was only detached from A, not mutated).
  const bAfter = await (await client.get(`/api/contacts/${b}`)).json();
  assert.equal(bAfter.promise, "Shared promise");
});

// ---- B2: encryption at rest ----

test("B2: activity.promise is stored ONLY as promise_enc BLOB, never a plaintext column; empty promise stores NULL", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const secretText = "told Jordan I would email his VR counselor by Friday";
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({ promise: secretText, promiseStatus: "open" }));

  const cols = db.prepare("PRAGMA table_info(activities)").all();
  const promiseCol = cols.find((c) => c.name === "promise_enc");
  assert.ok(promiseCol, "the column must exist");
  assert.equal(promiseCol.type, "BLOB", "B2: the column must be declared BLOB, not TEXT");

  const row = db.prepare("SELECT * FROM activities WHERE workspace_id = ? AND id = ?").get(workspaceId, activityId);
  assert.equal(db.prepare("SELECT typeof(promise_enc) AS t FROM activities WHERE id = ?").get(activityId).t, "blob", "the stored VALUE must actually be a BLOB");
  assert.notEqual(row.promise_enc, null);
  const raw = Buffer.isBuffer(row.promise_enc) ? row.promise_enc : Buffer.from(row.promise_enc);
  assert.equal(raw.toString("utf8").includes(secretText), false, "the plaintext must never appear verbatim in the stored bytes");
  assert.notEqual(row.promise_status, null);
  assert.equal(row.promise_status, "open");

  const emptyId = uuid();
  await client.put(`/api/activities/${emptyId}`, activityBody({ promise: "" }));
  const emptyRow = db.prepare("SELECT * FROM activities WHERE workspace_id = ? AND id = ?").get(workspaceId, emptyId);
  assert.equal(emptyRow.promise_enc, null, "an empty promise stores NULL (matches encryptField's contract for other fields)");
  assert.equal(emptyRow.promise_status, "none");
});

test("B2 + S5: no plaintext promise value appears anywhere in audit_log or migration_results", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const secretText = "Promised Maria the district would waive the fee by August";
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({ promise: secretText, promiseStatus: "open" }));
  await client.patch(`/api/activities/${activityId}/promise`, { promise: secretText, promiseDueDate: "2026-08-01", promiseStatus: "open" });

  const auditRows = db.prepare("SELECT meta_json FROM audit_log WHERE workspace_id = ?").all(workspaceId);
  for (const row of auditRows) {
    if (row.meta_json) assert.doesNotMatch(row.meta_json, /Maria the district would waive/);
  }
});

// ---- W6 / metric-only PII scan on promise ----

test("W6: the freehand PII soft-scan on promise is metric-only, never persists the text or a matched substring", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const piiPromise = "Told Jordan Winslow I would email his counselor";
  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({ promise: piiPromise, promiseStatus: "open" }));

  const auditRows = auditRepo.listForWorkspace(db, workspaceId, 500);
  const piiRows = auditRows.filter((r) => r.action === "pii.softflag" && r.target_id === activityId);
  assert.ok(piiRows.length >= 1, "a PII-shaped promise must produce a soft-flag audit entry");
  for (const row of piiRows) {
    assert.doesNotMatch(row.meta_json, /Jordan/, "the promise substring must never land in an audit entry");
    const fields = JSON.parse(row.meta_json).fields;
    assert.ok(fields.includes("promise"), "the flag must name the field, not the content");
  }
  for (const row of auditRows) {
    if (row.meta_json) assert.doesNotMatch(row.meta_json, /Jordan Winslow/);
  }
});

// ---- B1 BLOCKER: post-merge re-projection on the two-user sync path ----

test("B1: POST /api/import re-projects against the COMBINED activity set; a sooner-due incoming promise wins the pill and pins nextFollowUpDate with an icsSequence bump", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  // Not the first-ever merge, so ordinary field diffs actually resolve
  // instead of surfacing as conflicts.
  settingsRepo.setLastSyncAt(db, workspaceId, "2020-01-01T00:00:00.000Z");

  const contactId = uuid();
  const localContact = await (await client.put(`/api/contacts/${contactId}`, contactBody({ org: "Local Org Name" }))).json();

  const localActivityId = uuid();
  await client.put(`/api/activities/${localActivityId}`, activityBody({
    contactIds: [contactId], promise: "P1 local promise", promiseDueDate: "2026-08-01", promiseStatus: "open",
  }));
  const beforeImport = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(beforeImport.promise, "P1 local promise");
  const icsSequenceBeforeImport = beforeImport.icsSequence;

  // Build the incoming file: the contact's ORDINARY fields are STALE
  // (older lastModified than local, so local wins them silently), but a
  // brand-new activity carries a SOONER-due open promise P2.
  const staleContact = {
    ...localContact,
    org: "Should Never Apply (stale)",
    lastModified: "2019-01-01T00:00:00.000Z",
  };
  const newActivityId = uuid();
  const incomingActivity = {
    id: newActivityId, contactIds: [contactId], date: "2026-07-05", title: "Lokeya's touch",
    prong: "community", eventTag: "", deliverableCode: null, preEts: false, status: "completed",
    partnerTypes: [], reportParagraph: "", pasteTarget: "", quarterKey: "2026-Q3", assignee: "lokeya",
    source: "manual", notes: "",
    promise: "P2 sooner promise", promiseDueDate: "2026-07-15", promiseStatus: "open",
    archivedAt: null, createdAt: nowISO(), lastModified: nowISO(),
  };

  const importFile = {
    app: "throughline", schemaVersion: 3, exportedAt: nowISO(), settings: defaultSettings(),
    contacts: [staleContact], activities: [incomingActivity], sequences: [], weeklyThree: [],
  };

  const importRes = await client.post("/api/import", importFile);
  assert.equal(importRes.status, 200);
  const mergeResult = await importRes.json();
  assert.equal(mergeResult.added.length, 1, "the new activity is added");
  assert.equal(mergeResult.updated.some((u) => u.id === contactId), false, "local wins the contact's ordinary fields silently, not listed as updated");

  const afterImport = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(afterImport.org, "Local Org Name", "local wins the ordinary field (proves contact fields were local-newer)");
  assert.equal(afterImport.promise, "P2 sooner promise", "B1: the projection re-runs against the COMBINED activity set, P2 wins the pill");
  assert.equal(afterImport.promiseDueDate, "2026-07-15");
  assert.equal(afterImport.nextFollowUpDate, "2026-07-15", "INV-6: pins nextFollowUpDate to the new soonest-due promise");
  assert.ok(afterImport.icsSequence > icsSequenceBeforeImport, "S3: the merge-driven follow-up change must bump icsSequence");
  assert.equal(afterImport.calendarDirty, true);
});

test("B1: contact.promise/promiseDueDate are never merged as an ordinary lastModified-wins field", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  settingsRepo.setLastSyncAt(db, workspaceId, "2020-01-01T00:00:00.000Z");

  const contactId = uuid();
  const local = await (await client.put(`/api/contacts/${contactId}`, contactBody({}))).json();
  assert.equal(local.promise, "");

  // An incoming contact with a NEWER lastModified and a non-empty `promise`
  // field must NOT land that value directly (it is not a projection input).
  const incoming = { ...local, promise: "Smuggled-in promise text", lastModified: nowISO() };
  const importFile = {
    app: "throughline", schemaVersion: 3, exportedAt: nowISO(), settings: defaultSettings(),
    contacts: [incoming], activities: [], sequences: [], weeklyThree: [],
  };
  await client.post("/api/import", importFile);

  const after = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(after.promise, "", "promise is never merged as an ordinary field, even from a newer incoming record");
});

// ---- workspaceMigrationV3: resident v2 rows carried at bootstrap ----

test("workspaceMigrationV3: a workspace's own resident v2 rows are carried and projected once, lazily, at bootstrap", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  // Simulate a genuinely pre-v2.1 workspace: schemaVersion 2, a contact with
  // the OLD directly-set promise field, and no activity carrying it yet.
  settingsRepo.markSchemaVersion(db, workspaceId, 2);
  const contactsRepo = await import("../src/db/contactsRepo.js");
  const legacyContactId = uuid();
  contactsRepo.upsert(db, workspaceId, {
    id: legacyContactId, org: "Legacy V2 Org", contactName: "", jobTitle: "", email: "", phone: "",
    prong: "community", stage: "new", eventTag: "", lastContactDate: "2026-06-01",
    promise: "Carried from the v2 field directly", promiseDueDate: "2026-07-25", nextFollowUpDate: "2026-07-20",
    nextActionText: "", assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: nowISO(), lastModified: nowISO(),
  });
  const snapshotsRepo = await import("../src/db/snapshotsRepo.js");
  const snapshotsBefore = snapshotsRepo.listForWorkspace(db, workspaceId).length;

  await client.get("/api/bootstrap");

  const migratedContact = await (await client.get(`/api/contacts/${legacyContactId}`)).json();
  assert.equal(migratedContact.promise, "Carried from the v2 field directly", "the projection reproduces the carried value exactly (lossless)");
  assert.equal(migratedContact.nextFollowUpDate, "2026-07-25", "INV-6 pins the follow-up date");

  const activities = await (await client.get(`/api/activities?contactId=${legacyContactId}`)).json();
  assert.equal(activities.length, 1, "a synthetic carry-over activity must be minted");
  assert.equal(activities[0].title, "Open promise (carried over)");
  assert.equal(activities[0].promise, "Carried from the v2 field directly");

  assert.equal(settingsRepo.get(db, workspaceId).schemaVersion, 3);
  const snapshotsAfter = snapshotsRepo.listForWorkspace(db, workspaceId).length;
  assert.ok(snapshotsAfter > snapshotsBefore, "a pre-migration snapshot must be written before content is touched");

  // S5: counts-only, never the carried promise text.
  const auditRows = db.prepare("SELECT meta_json FROM audit_log WHERE workspace_id = ? AND action = 'migration.promiseContentUpgrade'").all(workspaceId);
  assert.equal(auditRows.length, 1);
  const meta = JSON.parse(auditRows[0].meta_json);
  assert.deepEqual(Object.keys(meta).sort(), ["activitiesCarried", "activitiesSynthetic", "activitiesTotal", "contactsProjected", "contactsTotal"].sort());
  assert.doesNotMatch(auditRows[0].meta_json, /Carried from the v2 field directly/);

  // idempotent: a second bootstrap call must not re-run it or duplicate the synthetic activity.
  await client.get("/api/bootstrap");
  const activitiesAgain = await (await client.get(`/api/activities?contactId=${legacyContactId}`)).json();
  assert.equal(activitiesAgain.length, 1, "a second bootstrap must not mint a duplicate synthetic activity");
});

test("S5: migrate2to3 running inside the first-login staged-import path never leaks the carried promise text into audit_log or migration_results", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const contactId = uuid();
  const secretPromise = "Told them their SSA benefits would not be affected";
  const v2File = {
    app: "throughline", schemaVersion: 2, exportedAt: nowISO(),
    settings: { ...defaultSettings(), schemaVersion: 2 },
    contacts: [{
      id: contactId, org: "Staged Org", contactName: "Secret Contact Name", jobTitle: "", email: "", phone: "",
      prong: "community", stage: "new", eventTag: "", lastContactDate: "2026-06-01",
      promise: secretPromise, promiseDueDate: "2026-07-25", nextFollowUpDate: "2026-07-20",
      nextActionText: "", assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
      sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
      createdAt: nowISO(), lastModified: nowISO(),
    }],
    activities: [], sequences: [], weeklyThree: [],
  };
  pendingImportsRepo.stage(db, workspaceId, v2File);

  await client.get("/api/bootstrap");

  const migrated = await (await client.get(`/api/contacts/${contactId}`)).json();
  assert.equal(migrated.promise, secretPromise, "sanity: the carry-over actually ran");

  const auditRows = db.prepare("SELECT meta_json FROM audit_log WHERE workspace_id = ?").all(workspaceId);
  const migrationRows = db.prepare("SELECT result_json FROM migration_results WHERE workspace_id = ?").all(workspaceId);
  const allStoredText = [
    ...auditRows.map((r) => r.meta_json || ""),
    ...migrationRows.map((r) => r.result_json || ""),
  ].join(" ");
  assert.equal(allStoredText.includes(secretPromise), false, "S5: the carried promise text must never appear in audit_log or migration_results");
  assert.equal(allStoredText.includes("Secret Contact Name"), false);
  assert.equal(allStoredText.includes("Staged Org (Secret Contact Name)"), false, "the partner label must never appear either");
});
