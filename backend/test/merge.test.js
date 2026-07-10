import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../src/db/connection.js";
import * as contactsRepo from "../src/db/contactsRepo.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import * as activitiesRepo from "../src/db/activitiesRepo.js";
import { runMerge, assertImportShape, ImportShapeError, CURRENT_SCHEMA_VERSION } from "../src/services/merge.js";
import { defaultSettings } from "../src/lib/validators.js";
import { newId } from "../src/lib/uuid.js";
import { nowISO } from "../src/lib/dateUtil.js";

function freshWorkspace(db) {
  const workspaceId = newId();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  settingsRepo.initDefaults(db, workspaceId, defaultSettings());
  return workspaceId;
}

function contact(overrides) {
  return {
    id: newId(),
    org: "Dallas Public Library",
    contactName: "Maria",
    jobTitle: "",
    email: "",
    phone: "",
    prong: "community",
    stage: "new",
    eventTag: "",
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: "2026-07-20",
    nextActionText: "Call to confirm",
    assignee: "niko",
    notes: "",
    status: "active",
    archivedReason: "",
    archivedAt: null,
    sequenceId: null,
    sequenceStep: null,
    cadenceOverrideDays: null,
    icsSequence: 0,
    calendarDirty: false,
    createdAt: nowISO(),
    lastModified: nowISO(),
    ...overrides,
  };
}

function activity(overrides) {
  return {
    id: newId(),
    contactIds: [],
    date: "2026-07-09",
    title: "Career fair booth",
    prong: "employer",
    eventTag: "",
    deliverableCode: null,
    preEts: true,
    status: "completed",
    partnerTypes: [],
    reportParagraph: "",
    pasteTarget: "",
    quarterKey: "2026-Q4",
    assignee: "niko",
    source: "manual",
    notes: "",
    archivedAt: null,
    createdAt: nowISO(),
    lastModified: nowISO(),
    ...overrides,
  };
}

function storeFile({ contacts = [], activities = [] } = {}) {
  return {
    app: "throughline",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: nowISO(),
    settings: defaultSettings(),
    contacts,
    activities,
    sequences: [],
    weeklyThree: [],
  };
}

test("assertImportShape rejects a non-Throughline file without applying anything", () => {
  assert.throws(() => assertImportShape({ app: "somethingelse" }), ImportShapeError);
  assert.throws(() => assertImportShape({ app: "throughline", schemaVersion: 999, contacts: [], activities: [] }), /newer version/);
});

test("first-ever merge (lastSyncAt null): a differing record is a conflict, never auto-applied", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  const id = newId();
  const local = contact({ id, org: "Old Org Name", lastModified: "2026-07-01T00:00:00.000Z" });
  contactsRepo.upsert(db, workspaceId, local);

  const incoming = contact({ id, org: "New Org Name", lastModified: "2026-07-05T00:00:00.000Z" });
  const result = runMerge(db, { workspaceId, file: storeFile({ contacts: [incoming] }) });

  assert.equal(result.conflicts.length, 1, "differing record on first-ever merge must be a conflict");
  assert.equal(result.updated.length, 0);
  const stored = contactsRepo.get(db, workspaceId, id);
  assert.equal(stored.org, "Old Org Name", "conflict must NOT be auto-applied");
});

test("added: a record absent locally is applied and reported", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-01-01T00:00:00.000Z"); // not the first-ever merge
  const incoming = contact({ org: "Brand New Partner" });
  const result = runMerge(db, { workspaceId, file: storeFile({ contacts: [incoming] }) });
  assert.equal(result.added.length, 1);
  assert.equal(contactsRepo.get(db, workspaceId, incoming.id).org, "Brand New Partner");
});

test("needsFix: an invariant violator is never applied and never dropped", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-01-01T00:00:00.000Z");
  const bad = contact({ prong: "not-a-real-prong" });
  const result = runMerge(db, { workspaceId, file: storeFile({ contacts: [bad] }) });
  assert.equal(result.needsFix.length, 1);
  assert.equal(result.added.length, 0);
  assert.equal(contactsRepo.get(db, workspaceId, bad.id), null, "an enum violator must never be written");
});

test("Fix A2: updated only lists local-replaced records, not local-newer no-ops", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-07-01T00:00:00.000Z");
  const id = newId();
  // Local changed AFTER lastSyncAt; incoming did NOT change after lastSyncAt -> local wins silently, no-op.
  const local = contact({ id, org: "Local Newer", lastModified: "2026-07-10T00:00:00.000Z" });
  contactsRepo.upsert(db, workspaceId, local);
  const incoming = contact({ id, org: "Incoming Stale", lastModified: "2026-06-15T00:00:00.000Z" });
  const result = runMerge(db, { workspaceId, file: storeFile({ contacts: [incoming] }) });
  assert.equal(result.updated.length, 0, "local-newer must not appear in updated (Fix A2)");
  assert.equal(result.conflicts.length, 0);
  assert.equal(contactsRepo.get(db, workspaceId, id).org, "Local Newer");
});

test("Fix 2: importAll never writes Settings except lastSyncAt (v2: userName included)", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  const before = settingsRepo.get(db, workspaceId);
  const incomingFile = storeFile({});
  incomingFile.settings = { ...defaultSettings(), userName: "Lokeya", alarmTime: "23:59", reviewDay: "FR" };
  runMerge(db, { workspaceId, file: incomingFile });
  const after = settingsRepo.get(db, workspaceId);
  assert.equal(after.userName, before.userName, "userName must not change on import");
  assert.equal(after.alarmTime, before.alarmTime, "alarmTime must not change on import");
  assert.equal(after.reviewDay, before.reviewDay, "reviewDay must not change on import");
  assert.notEqual(after.lastSyncAt, before.lastSyncAt, "lastSyncAt is the ONLY settings write");
});

test("v2 INV-8: a merge silently scrubs a contactIds entry that does not resolve to a contact in the workspace", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-01-01T00:00:00.000Z");
  const danglingId = newId(); // never created as a contact in this workspace
  const incomingActivity = activity({ contactIds: [danglingId] });
  const result = runMerge(db, { workspaceId, file: storeFile({ activities: [incomingActivity] }) });

  assert.equal(result.added.length, 1, "the activity itself is still added, only the dangling id is scrubbed");
  assert.equal(result.needsFix.length, 0, "a dangling contactIds entry is a silent scrub, never routed to needsFix");
  const stored = activitiesRepo.get(db, workspaceId, incomingActivity.id);
  assert.deepEqual(stored.contactIds, [], "the dangling id must be gone after the scrub");
});

test("v2 INV-8: a merge keeps a contactIds entry that DOES resolve to a real contact, even one added in the same import", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-01-01T00:00:00.000Z");
  const c = contact({ org: "Real Partner" });
  const a = activity({ contactIds: [c.id] });
  const result = runMerge(db, { workspaceId, file: storeFile({ contacts: [c], activities: [a] }) });

  assert.equal(result.needsFix.length, 0);
  const stored = activitiesRepo.get(db, workspaceId, a.id);
  assert.deepEqual(stored.contactIds, [c.id], "a contact added in the SAME import must not be scrubbed");
});

test("v2: assertImportShape migrates a schemaVersion 1 file to 2 before merge (contactId -> contactIds, Event: backfill)", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  settingsRepo.setLastSyncAt(db, workspaceId, "2026-01-01T00:00:00.000Z");

  const contactId = newId();
  const v1Contact = {
    id: contactId, org: "State Fair Booth", contactName: "Pat", email: "", phone: "",
    prong: "employer", stage: "new", lastContactDate: null, promise: "", promiseDueDate: null,
    nextFollowUpDate: "2026-07-20", nextActionText: "", assignee: "niko",
    notes: "Event: State Fair 2026", // exact quick-capture shape: must promote
    status: "active", archivedReason: "", archivedAt: null, sequenceId: null, sequenceStep: null,
    cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: nowISO(), lastModified: nowISO(),
  };
  const v1Activity = {
    id: newId(), contactId, date: "2026-06-20", title: "Booth walkthrough", prong: "employer",
    deliverableCode: null, preEts: true, status: "completed", partnerTypes: [], reportParagraph: "",
    pasteTarget: "", quarterKey: "2026-Q4", assignee: "niko", source: "manual", notes: "",
    createdAt: nowISO(), lastModified: nowISO(),
  };
  const v1Settings = {
    schemaVersion: 1, currentUser: "lokeya", lastBackupAt: null, lastSyncAt: null,
    cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 },
    alarmTime: "09:00", timezone: "America/Chicago", onboardedAt: null, reviewDay: "MO",
  };
  const v1File = {
    app: "throughline", schemaVersion: 1, exportedAt: nowISO(),
    settings: v1Settings,
    contacts: [v1Contact], activities: [v1Activity], sequences: [], weeklyThree: [],
  };

  const migrated = assertImportShape(v1File);
  // v2.1: migrateUp now chains ALL THE WAY to the current version (3), not
  // just the 1->2 step, so a v1 file lands fully migrated in one call.
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.contacts[0].eventTag, "State Fair 2026");
  assert.equal(migrated.contacts[0].notes, "", "the exact quick-capture shape must be wiped after promotion");
  assert.deepEqual(migrated.activities[0].contactIds, [contactId]);
  assert.equal(migrated.activities[0].contactId, undefined, "the legacy scalar field must be dropped");
  assert.equal(migrated.activities[0].promiseStatus, "none", "the 2->3 step also ran, defaulting the new promise fields");

  const result = runMerge(db, { workspaceId, file: migrated });
  const storedContact = contactsRepo.get(db, workspaceId, contactId);
  assert.equal(storedContact.eventTag, "State Fair 2026");
  const storedActivity = activitiesRepo.get(db, workspaceId, v1Activity.id);
  assert.deepEqual(storedActivity.contactIds, [contactId]);
});

test("v2 BLOCKER-1 regression: a freehand note that starts with \"Event: \" but continues with real content is NEVER wiped", () => {
  const longNote = "Event: they seemed rushed, circle back after the grant closes and ask about the fall cohort budget approval timeline which they mentioned twice";
  assert.ok(longNote.slice("Event: ".length).length > 80, "fixture must actually exceed the 80-char cap to be a real test");

  const v1Contact = {
    id: newId(), org: "Rushed Partner", contactName: "", email: "", phone: "", prong: "community",
    stage: "new", lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20",
    nextActionText: "", assignee: "niko", notes: longNote, status: "active", archivedReason: "",
    archivedAt: null, sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0,
    calendarDirty: false, createdAt: nowISO(), lastModified: nowISO(),
  };
  const v1File = {
    app: "throughline", schemaVersion: 1, exportedAt: nowISO(), settings: defaultSettings(),
    contacts: [v1Contact], activities: [], sequences: [], weeklyThree: [],
  };
  const migrated = assertImportShape(v1File);
  assert.equal(migrated.contacts[0].notes, longNote, "an over-length or freehand-continued note must be left completely untouched");
  assert.equal(migrated.contacts[0].eventTag, "", "no promotion happens when the shape does not match exactly");
});

test("v2: migrate1to2 is idempotent (running it twice on its own output yields identical state)", () => {
  const v1Contact = {
    id: newId(), org: "Idempotency Org", contactName: "", email: "", phone: "", prong: "community",
    stage: "new", lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20",
    nextActionText: "", assignee: "niko", notes: "Event: Quick Capture Fair", status: "active",
    archivedReason: "", archivedAt: null, sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
    icsSequence: 0, calendarDirty: false, createdAt: nowISO(), lastModified: nowISO(),
  };
  const v1File = {
    app: "throughline", schemaVersion: 1, exportedAt: nowISO(), settings: defaultSettings(),
    contacts: [v1Contact], activities: [], sequences: [], weeklyThree: [],
  };
  const once = assertImportShape(v1File);
  const twice = assertImportShape(once); // schemaVersion already 2, so this is a straight pass-through per the version gate
  assert.deepEqual(once, twice);
});

test("idempotent: running the same import twice yields identical state, no duplicates", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  const file = storeFile({ contacts: [contact({ org: "Idempotent Org" })] });

  const first = runMerge(db, { workspaceId, file });
  const afterFirst = contactsRepo.listAll(db, workspaceId);
  assert.equal(afterFirst.length, 1);

  const second = runMerge(db, { workspaceId, file });
  const afterSecond = contactsRepo.listAll(db, workspaceId);
  assert.equal(afterSecond.length, 1, "re-importing the same file must not create a duplicate");
  assert.deepEqual(afterSecond, afterFirst, "state must be identical after a repeated import");
});

test("preserves ids across merge (migration idempotency guarantee)", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  const c = contact({});
  runMerge(db, { workspaceId, file: storeFile({ contacts: [c] }) });
  const stored = contactsRepo.get(db, workspaceId, c.id);
  assert.equal(stored.id, c.id);
});
