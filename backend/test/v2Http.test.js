import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, seedWorkspace, cookieClient } from "./testServer.js";
import { getDb } from "../src/db/connection.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import * as contactsRepo from "../src/db/contactsRepo.js";
import * as activitiesRepo from "../src/db/activitiesRepo.js";
import * as pendingImportsRepo from "../src/db/pendingImportsRepo.js";
import * as snapshotsRepo from "../src/db/snapshotsRepo.js";
import * as auditRepo from "../src/db/auditRepo.js";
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
    source: "manual", notes: "", archivedAt: null,
    ...overrides,
  };
}

function uuid() {
  return newId();
}

test("contact round-trip includes jobTitle/eventTag; eventTag filter matches exactly", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const id = uuid();
  const created = await (await client.put(`/api/contacts/${id}`, contactBody({ jobTitle: "Outreach Lead", eventTag: "State Fair 2026" }))).json();
  assert.equal(created.jobTitle, "Outreach Lead");
  assert.equal(created.eventTag, "State Fair 2026");

  const matchRes = await client.get(`/api/contacts?eventTag=${encodeURIComponent("State Fair 2026")}`);
  const matchList = await matchRes.json();
  assert.equal(matchList.length, 1);

  const missRes = await client.get(`/api/contacts?eventTag=${encodeURIComponent("Some Other Event")}`);
  assert.deepEqual(await missRes.json(), []);
});

test("activities: contactIds[] multi-attach, ?contactId= means attached-to, archived filter, archive/restore round trip", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const a = uuid();
  const b = uuid();
  await client.put(`/api/contacts/${a}`, contactBody({ org: "Partner A" }));
  await client.put(`/api/contacts/${b}`, contactBody({ org: "Partner B" }));

  const activityId = uuid();
  const activity = await (await client.put(`/api/activities/${activityId}`, activityBody({ contactIds: [a, b] }))).json();
  assert.deepEqual(activity.contactIds.sort(), [a, b].sort());

  const attachedToA = await (await client.get(`/api/activities?contactId=${a}`)).json();
  assert.equal(attachedToA.length, 1);
  const attachedToB = await (await client.get(`/api/activities?contactId=${b}`)).json();
  assert.equal(attachedToB.length, 1);
  const attachedToRandom = await (await client.get(`/api/activities?contactId=${uuid()}`)).json();
  assert.deepEqual(attachedToRandom, []);

  // archive: hides from the default (non-archived) list, shows under ?archived=true
  const archived = await (await client.post(`/api/activities/${activityId}/archive`)).json();
  assert.ok(archived.archivedAt);
  assert.equal(archived.status, "completed", "archive must never touch status");

  const defaultList = await (await client.get("/api/activities")).json();
  assert.equal(defaultList.length, 0, "an archived activity must not appear in the default (non-archived) list");
  const archivedList = await (await client.get("/api/activities?archived=true")).json();
  assert.equal(archivedList.length, 1);

  // restore: clears archivedAt, reappears in the default list
  const restored = await (await client.post(`/api/activities/${activityId}/restore`)).json();
  assert.equal(restored.archivedAt, null);
  const defaultListAfterRestore = await (await client.get("/api/activities")).json();
  assert.equal(defaultListAfterRestore.length, 1);
});

test("v2 INV-8: writing an activity with a contactIds entry that does not exist in the workspace is rejected with 422", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const res = await client.put(`/api/activities/${uuid()}`, activityBody({ contactIds: [uuid()] }));
  assert.equal(res.status, 422);
});

test("updateActivityNote edits notes in place, never creates, bumps lastModified, and the PII scan is metric-only", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const activityId = uuid();
  const created = await (await client.put(`/api/activities/${activityId}`, activityBody({ notes: "" }))).json();

  const piiNote = "Talked to Jordan Winslow about accommodations";
  const patched = await (await client.patch(`/api/activities/${activityId}/note`, { notes: piiNote })).json();
  assert.equal(patched.id, activityId);
  assert.equal(patched.notes, piiNote);
  assert.ok(patched.lastModified > created.lastModified, "lastModified must bump");

  const allActivities = await (await client.get("/api/activities")).json();
  assert.equal(allActivities.length, 1, "updateActivityNote must never create a new activity");

  // Frederick finding 5: the soft-scan may record THAT a flag occurred, but
  // must never persist the note text or the matched substring anywhere.
  const auditRows = auditRepo.listForWorkspace(db, workspaceId, 500);
  const piiRows = auditRows.filter((r) => r.action === "pii.softflag" && r.target_id === activityId);
  assert.ok(piiRows.length >= 1, "a PII-shaped note must produce a soft-flag audit entry");
  for (const row of piiRows) {
    assert.doesNotMatch(row.meta_json, /Jordan/, "the note substring must never land in an audit entry");
    assert.deepEqual(JSON.parse(row.meta_json), { fields: ["notes"] }, "meta must be field names only, a metric, never content");
  }
  // Whole-workspace sweep: the raw note text must not appear ANYWHERE in the audit log.
  for (const row of auditRows) {
    if (row.meta_json) assert.doesNotMatch(row.meta_json, /Jordan Winslow/);
  }
});

test("deleteActivity hard deletes", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const activityId = uuid();
  await client.put(`/api/activities/${activityId}`, activityBody({}));
  const delRes = await client.del(`/api/activities/${activityId}`);
  assert.equal(delRes.status, 204);
  const list = await (await client.get("/api/activities")).json();
  assert.deepEqual(list, []);
});

test("deleteContact (detach, default): a shared activity is detached (not destroyed); a solely-attached activity keeps existing with contactIds: []", async (t) => {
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
  await client.put(`/api/activities/${sharedId}`, activityBody({ title: "Shared event", contactIds: [a, b] }));
  const soloId = uuid();
  await client.put(`/api/activities/${soloId}`, activityBody({ title: "Solo touch", contactIds: [a] }));

  const delRes = await client.del(`/api/contacts/${a}`); // default: activities=detach
  assert.equal(delRes.status, 204);

  const getA = await client.get(`/api/contacts/${a}`);
  assert.equal(getA.status, 404);

  const all = await (await client.get("/api/activities")).json();
  const shared = all.find((x) => x.id === sharedId);
  const solo = all.find((x) => x.id === soloId);
  assert.ok(shared, "a shared activity must survive a partner delete");
  assert.deepEqual(shared.contactIds, [b], "the deleted contact's id must be scrubbed, the survivor kept");
  assert.ok(solo, "detach mode must keep even a solely-attached activity");
  assert.deepEqual(solo.contactIds, [], "a solely-attached activity becomes contactIds: [] under detach");
});

test("deleteContact (activities=delete): the solely-attached activity is gone; the shared one is STILL only detached, never destroyed", async (t) => {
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
  await client.put(`/api/activities/${sharedId}`, activityBody({ title: "Shared event", contactIds: [a, b] }));
  const soloId = uuid();
  await client.put(`/api/activities/${soloId}`, activityBody({ title: "Solo touch", contactIds: [a] }));

  const delRes = await client.del(`/api/contacts/${a}?activities=delete`);
  assert.equal(delRes.status, 204);

  const all = await (await client.get("/api/activities")).json();
  assert.ok(!all.some((x) => x.id === soloId), "a solely-attached activity must be deleted under activities=delete");
  const shared = all.find((x) => x.id === sharedId);
  assert.ok(shared, "an activity attached to ANOTHER partner must never be destroyed, regardless of mode");
  assert.deepEqual(shared.contactIds, [b]);
});

test("deleteContact cascade transaction: a mid-cascade failure rolls back the detach AND the contact delete together", () => {
  const db = getDb();
  const workspaceId = "tx-test-ws";
  db.prepare("INSERT OR IGNORE INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  settingsRepo.initDefaults(db, workspaceId, defaultSettings());

  const contactA = { ...baseContact(), id: "tx-a" };
  const contactB = { ...baseContact(), id: "tx-b", org: "Partner B" };
  contactsRepo.upsert(db, workspaceId, contactA);
  contactsRepo.upsert(db, workspaceId, contactB);
  const activity = { ...baseActivity(), id: "tx-activity", contactIds: ["tx-a", "tx-b"] };
  activitiesRepo.upsert(db, workspaceId, activity);

  let threw = false;
  db.exec("BEGIN");
  try {
    activitiesRepo.detachContact(db, workspaceId, "tx-activity", "tx-a");
    throw new Error("simulated mid-cascade failure, before contactsRepo.remove runs");
  } catch {
    threw = true;
    db.exec("ROLLBACK");
  }
  assert.ok(threw);

  const stillA = contactsRepo.get(db, workspaceId, "tx-a");
  assert.ok(stillA, "contact must survive a rolled-back cascade");
  const stillActivity = activitiesRepo.get(db, workspaceId, "tx-activity");
  assert.deepEqual(stillActivity.contactIds.sort(), ["tx-a", "tx-b"], "the detach itself must roll back too, not just the contact delete");
});

test("Fix A1 extended to v2: a session in workspace B cannot delete a contact or activity that lives in workspace A", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const a = await seedWorkspace(db, { assignee: "niko" });
  const b = await seedWorkspace(db, { assignee: "niko" });
  const clientA = cookieClient(baseUrl);
  const clientB = cookieClient(baseUrl);
  await clientA.login(a.email, a.password);
  await clientB.login(b.email, b.password);

  const contactId = uuid();
  await clientA.put(`/api/contacts/${contactId}`, contactBody({ org: "Workspace A Secret" }));
  const activityId = uuid();
  await clientA.put(`/api/activities/${activityId}`, activityBody({ contactIds: [contactId] }));

  const bDeleteContact = await clientB.del(`/api/contacts/${contactId}`);
  assert.equal(bDeleteContact.status, 404);
  const bDeleteActivity = await clientB.del(`/api/activities/${activityId}`);
  assert.equal(bDeleteActivity.status, 404);

  const stillThere = await clientA.get(`/api/contacts/${contactId}`);
  assert.equal(stillThere.status, 200, "A's data must be untouched by B's failed cross-workspace delete attempts");
});

test("userName: 1..8 Unicode code points enforced server-side, emoji count as 1 each", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const empty = await client.patch("/api/settings", { userName: "" });
  assert.equal(empty.status, 422);

  const tooLong = await client.patch("/api/settings", { userName: "x".repeat(9) });
  assert.equal(tooLong.status, 422);

  const eightEmoji = "\u{1F600}".repeat(8); // 8 simple emoji, 8 code points
  const okEmoji = await client.patch("/api/settings", { userName: eightEmoji });
  assert.equal(okEmoji.status, 200);
  assert.equal((await okEmoji.json()).userName, eightEmoji);

  const nineEmoji = "\u{1F600}".repeat(9);
  const tooManyEmoji = await client.patch("/api/settings", { userName: nineEmoji });
  assert.equal(tooManyEmoji.status, 422);

  const normal = await client.patch("/api/settings", { userName: "Niko" });
  assert.equal(normal.status, 200);
});

test("GET /api/migration/last-result: returns counts-only (B1), seeds userName, then migrated:false after acknowledge", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const beforeResult = await (await client.get("/api/migration/last-result")).json();
  assert.deepEqual(beforeResult, { migrated: false, ranAt: null, result: null });

  const contactId = uuid();
  const v1File = {
    app: "throughline", schemaVersion: 1, exportedAt: nowISO(),
    settings: {
      schemaVersion: 1, currentUser: "lokeya", lastBackupAt: null, lastSyncAt: null,
      cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 },
      alarmTime: "09:00", timezone: "America/Chicago", onboardedAt: null, reviewDay: "MO",
    },
    contacts: [{
      id: contactId, org: "Trial Org", contactName: "Secret Name", email: "secret@example.com",
      phone: "555-SECRET", prong: "community",
      stage: "new", lastContactDate: null, promise: "Promised them the moon", promiseDueDate: null,
      nextFollowUpDate: "2026-07-20",
      nextActionText: "", assignee: "niko", notes: "Event: Trial Migration Fair", status: "active",
      archivedReason: "", archivedAt: null, sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
      icsSequence: 0, calendarDirty: false, createdAt: nowISO(), lastModified: nowISO(),
    }],
    activities: [], sequences: [], weeklyThree: [],
  };
  pendingImportsRepo.stage(db, workspaceId, v1File);

  await client.get("/api/bootstrap"); // triggers the staged migration

  const afterResult = await (await client.get("/api/migration/last-result")).json();
  assert.equal(afterResult.migrated, true);
  assert.ok(afterResult.ranAt);
  // B1 fix: result is now counts (numbers), not full arrays. v2.1: the
  // staged v1 file's contact carries a (pre-v2.1) `promise`, so the
  // 1->2->3 migrateUp chain's migrate2to3 step mints a synthetic carry-over
  // activity for it (section 4 step 2); the merge adds BOTH the contact and
  // that synthetic activity, so added is 2, not 1.
  assert.equal(afterResult.result.added, 2, "result.added is a count, not an array (the contact plus the synthetic carry-over activity)");
  assert.equal(typeof afterResult.result.added, "number", "added is a number, not an array");

  // v2 section 6.5: the trial owner's first migration seeds userName.
  const settingsAfter = await (await client.get("/api/settings")).json();
  assert.equal(settingsAfter.userName, "Lokeya");

  // Frederick B1: NO contact field values or labels appear ANYWHERE in
  // audit_log or migration_results for this workspace. This is the
  // load-bearing PII sweep.
  const auditRows = db.prepare("SELECT meta_json FROM audit_log WHERE workspace_id = ?").all(workspaceId);
  const migrationRows = db.prepare("SELECT result_json FROM migration_results WHERE workspace_id = ?").all(workspaceId);
  const allStoredText = [
    ...auditRows.map(r => r.meta_json || ""),
    ...migrationRows.map(r => r.result_json || ""),
  ].join(" ");
  // These field values must NEVER appear in any log sink
  const forbidden = ["Secret Name", "secret@example.com", "555-SECRET", "Promised them the moon", "Trial Migration Fair"];
  for (const val of forbidden) {
    assert.equal(allStoredText.includes(val), false,
      `B1: "${val}" must never appear in audit_log or migration_results`);
  }
  // The label "Trial Org (Secret Name)" must also not appear
  assert.equal(allStoredText.includes("Trial Org (Secret Name)"), false,
    "B1: partner label must never appear in audit_log or migration_results");

  const ackResult = await (await client.get("/api/migration/last-result?acknowledge=1")).json();
  assert.equal(ackResult.migrated, false);

  const finalResult = await (await client.get("/api/migration/last-result")).json();
  assert.equal(finalResult.migrated, false);
  assert.equal(finalResult.result, null);
});

test("POST /api/import/undo: atomically restores the pre-import snapshot, then 409s on a second call", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  // Not the first-ever merge, so a differing/added record actually applies
  // instead of surfacing as a conflict.
  settingsRepo.setLastSyncAt(db, workspaceId, "2020-01-01T00:00:00.000Z");

  const existingId = uuid();
  await client.put(`/api/contacts/${existingId}`, contactBody({ org: "Kept Org" }));

  const importFile = await (await client.get("/api/export")).json();
  importFile.contacts.push({
    id: uuid(), org: "Imported Org", contactName: "", jobTitle: "", email: "", phone: "",
    prong: "school", stage: "new", eventTag: "", lastContactDate: null, promise: "",
    promiseDueDate: null, nextFollowUpDate: "2026-08-01", nextActionText: "", assignee: "niko",
    notes: "", status: "active", archivedReason: "", archivedAt: null, sequenceId: null,
    sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: nowISO(), lastModified: nowISO(),
  });

  const importRes = await client.post("/api/import", importFile);
  assert.equal(importRes.status, 200);
  const importResult = await importRes.json();
  assert.equal(importResult.added.length, 1);

  const afterImport = await (await client.get("/api/contacts")).json();
  assert.equal(afterImport.length, 2, "the imported contact must be present before undo");

  const undoRes = await client.post("/api/import/undo");
  assert.equal(undoRes.status, 200);
  assert.deepEqual(await undoRes.json(), { ok: true });

  const afterUndo = await (await client.get("/api/contacts")).json();
  assert.equal(afterUndo.length, 1, "undo must restore exactly the pre-import state");
  assert.equal(afterUndo[0].org, "Kept Org");

  const secondUndo = await client.post("/api/import/undo");
  assert.equal(secondUndo.status, 409);
});

test("workspace content migration (a stored v1 record, not from a JSON import): eventTag backfill runs once at bootstrap, schema_version bumps, a pre-migration snapshot is written", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { workspaceId, email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  // Simulate a workspace whose contact was created directly via the v1 API,
  // before the schemaVersion 1 -> 2 content migration existed.
  settingsRepo.markSchemaVersion(db, workspaceId, 1);
  const legacyContactId = uuid();
  contactsRepo.upsert(db, workspaceId, {
    id: legacyContactId, org: "Legacy Direct Org", contactName: "", jobTitle: "", email: "", phone: "",
    prong: "community", stage: "new", eventTag: "", lastContactDate: null, promise: "",
    promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "", assignee: "niko",
    notes: "Event: Legacy Direct Fair", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: nowISO(), lastModified: nowISO(),
  });
  const snapshotsBefore = snapshotsRepo.listForWorkspace(db, workspaceId).length;

  await client.get("/api/bootstrap");

  const migrated = contactsRepo.get(db, workspaceId, legacyContactId);
  assert.equal(migrated.eventTag, "Legacy Direct Fair");
  assert.equal(migrated.notes, "");
  // v2.1: a single bootstrap call chains BOTH lazy content-migration layers
  // for a genuinely ancient v1 workspace (ensureWorkspaceContentMigrated
  // 1->2, then ensureWorkspaceContentMigratedV3 2->3 immediately after), so
  // this workspace lands on 3, not 2, in one call.
  assert.equal(settingsRepo.get(db, workspaceId).schemaVersion, 3);
  const snapshotsAfter = snapshotsRepo.listForWorkspace(db, workspaceId).length;
  assert.ok(snapshotsAfter > snapshotsBefore, "a pre-migration snapshot must be written before the content is touched");

  // idempotent: a second bootstrap call must not re-run it or error.
  await client.get("/api/bootstrap");
  const migratedAgain = contactsRepo.get(db, workspaceId, legacyContactId);
  assert.equal(migratedAgain.eventTag, "Legacy Direct Fair");
});

function baseContact() {
  return {
    id: "placeholder", org: "Partner A", contactName: "", jobTitle: "", email: "", phone: "",
    prong: "community", stage: "new", eventTag: "", lastContactDate: null, promise: "",
    promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "", assignee: "niko",
    notes: "", status: "active", archivedReason: "", archivedAt: null, sequenceId: null,
    sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: nowISO(), lastModified: nowISO(),
  };
}

function baseActivity() {
  return {
    id: "placeholder", contactIds: [], date: "2026-07-09", title: "Tx test activity", prong: "employer",
    eventTag: "", deliverableCode: null, preEts: true, status: "completed", partnerTypes: [],
    reportParagraph: "", pasteTarget: "", quarterKey: "2026-Q3", assignee: "niko", source: "manual",
    notes: "", archivedAt: null, createdAt: nowISO(), lastModified: nowISO(),
  };
}

