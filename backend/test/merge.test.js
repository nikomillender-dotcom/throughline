import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../src/db/connection.js";
import * as contactsRepo from "../src/db/contactsRepo.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import { runMerge, assertImportShape, ImportShapeError } from "../src/services/merge.js";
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
    email: "",
    phone: "",
    prong: "community",
    stage: "new",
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

function storeFile({ contacts = [], activities = [] } = {}) {
  return { app: "throughline", schemaVersion: 1, exportedAt: nowISO(), settings: defaultSettings(), contacts, activities, sequences: [], weeklyThree: [] };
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

test("Fix 2: importAll never writes Settings except lastSyncAt", () => {
  const db = getDb();
  const workspaceId = freshWorkspace(db);
  const before = settingsRepo.get(db, workspaceId);
  const incomingFile = storeFile({});
  incomingFile.settings = { ...defaultSettings(), currentUser: "lokeya", alarmTime: "23:59", reviewDay: "FR" };
  runMerge(db, { workspaceId, file: incomingFile });
  const after = settingsRepo.get(db, workspaceId);
  assert.equal(after.currentUser, before.currentUser, "currentUser must not change on import");
  assert.equal(after.alarmTime, before.alarmTime, "alarmTime must not change on import");
  assert.equal(after.reviewDay, before.reviewDay, "reviewDay must not change on import");
  assert.notEqual(after.lastSyncAt, before.lastSyncAt, "lastSyncAt is the ONLY settings write");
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
