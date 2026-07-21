// LOCAL PROVING GROUND for the real client data path: proves
// SupabaseDataStore/SupabaseAuthStore (src/store/supabaseDataStore.js,
// supabaseAuthStore.js) actually round-trip through Hubert's REAL SQL
// (backend/supabase/migrations/*.sql) via a local pglite instance, using
// the SAME REST call shapes (rpc name, snake_case param keys) the code
// would send against a live Supabase project. The transport is a shim
// (_v3SupabaseSeamShim.mjs, fully commented on what it fakes vs what is
// real); everything downstream of that shim is genuine Postgres: RLS,
// SECURITY DEFINER, encryption, the H12 workspace-membership guard.
//
// This is Edelgard's own integration-level suite (edelgard-v3-integration.md),
// not a re-run of Hubert's 45 backend tests (those already prove the SQL
// logic in isolation) or Lysithea's front-end suites (those prove the UI
// against her mocks). This suite's job is the SEAM ITSELF: do the adapter's
// RPC calls match Hubert's real function signatures, and does the composed
// return shape (e.g. mergeDuplicateContact's re-fetch-after-void-RPC) match
// what the UI already consumes.
//
// Run: node --test verification/verify_v3_supabase_seam.mjs
// (requires backend/supabase/node_modules; run `npm install` in
// backend/supabase/ first, same as Hubert's own suite.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../backend/supabase/test/harness.mjs";
import { makeSeamFetch } from "./_v3SupabaseSeamShim.mjs";
import { SupabaseRestClient } from "../src/store/supabaseRestClient.js";
import { SupabaseDataStore } from "../src/store/supabaseDataStore.js";
import { SupabaseAuthStore } from "../src/store/supabaseAuthStore.js";

const ANON_KEY = "test-anon-key";

/** One "backend" per test: shares the identities/passwords maps across every
 *  rig() call so multiple SupabaseRestClient instances (simulating separate
 *  browser sessions/devices) against the SAME pglite db can genuinely sign
 *  in as accounts a DIFFERENT rig created, exactly like a real backend. */
function createBackend(db) {
  const identities = new Map(); // token (= userId, shim-only) -> userId
  const passwords = new Map(); // email -> plaintext password (shim-only)
  return {
    makeRig() {
      const fetchImpl = makeSeamFetch(db, { identities, passwords, anonKey: ANON_KEY });
      const client = new SupabaseRestClient({ url: "https://seam.test", anonKey: ANON_KEY, fetchImpl });
      const authStore = new SupabaseAuthStore(client);
      const store = new SupabaseDataStore(client);
      return { client, authStore, store };
    },
  };
}

async function signUpAndInit(backend, username, password) {
  const rig = backend.makeRig();
  const result = await rig.authStore.signUp(username, password);
  assert.equal(result.ok, true, `signUp should succeed: ${JSON.stringify(result)}`);
  await rig.store.init();
  return { ...rig, signUpResult: result };
}

test("signUp: real generate_recovery_pin RPC round trip, 13-char grouped display", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { signUpResult } = await signUpAndInit(backend, "seamuser1", "correct horse battery staple");
  assert.ok(signUpResult.recoveryPin, "a recoveryPin must be returned");
  assert.match(signUpResult.recoveryPin, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{5}$/, "13 chars grouped 4-4-5");
});

test("signIn: correct password succeeds, wrong password returns invalid-credentials (F9 uniform)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  await signUpAndInit(backend, "seamuser2", "correct horse battery staple");

  const rig2 = backend.makeRig();
  const wrong = await rig2.authStore.signIn("seamuser2", "not the password");
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, "invalid-credentials");

  const unknownUser = await rig2.authStore.signIn("nobody-by-this-name", "whatever");
  assert.equal(unknownUser.ok, false);
  assert.equal(unknownUser.code, "invalid-credentials", "unknown username maps to the SAME code as a wrong password (F9)");

  const rig3 = backend.makeRig();
  const right = await rig3.authStore.signIn("seamuser2", "correct horse battery staple");
  assert.equal(right.ok, true);
});

test("saveContact -> getContact -> listContacts: real encrypt_pii/decrypt_pii round trip through the RPC layer", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamcontacts", "a very good password 1");

  const saved = await store.saveContact({
    org: "Seam Test Org",
    contactName: "Jordan Lee",
    prong: "community",
    status: "active",
    nextFollowUpDate: "2031-01-01",
  });
  assert.ok(saved.id);
  assert.equal(saved.org, "Seam Test Org");
  assert.equal(saved.contactName, "Jordan Lee", "PII round-tripped through encrypt_pii/decrypt_pii, not left ciphertext");

  const fetched = await store.getContact(saved.id);
  assert.equal(fetched.contactName, "Jordan Lee");

  const list = await store.listContacts({ status: "active" });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, saved.id);
});

test("saveContact: a stale expected_last_modified is REJECTED (applied=false), not silently clobbered", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamlww", "a very good password 2");

  const first = await store.saveContact({
    org: "LWW Org", contactName: "A", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });

  await assert.rejects(
    () =>
      store.saveContact({
        id: first.id, org: "LWW Org", contactName: "STALE WRITE", prong: "community",
        status: "active", nextFollowUpDate: "2031-01-01",
        lastModified: "2000-01-01T00:00:00.000Z", // deliberately stale
      }),
    /changed elsewhere/,
    "a stale write must surface as a rejection the UI can show, not a silent overwrite"
  );

  const current = await store.getContact(first.id);
  assert.equal(current.contactName, "A", "the stale write must not have applied");
});

test("archiveContact / restoreContact: real RPC round trip", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamarchive", "a very good password 3");
  const c = await store.saveContact({
    org: "Archive Org", contactName: "B", prong: "school", status: "active", nextFollowUpDate: "2031-01-01",
  });
  await store.archiveContact(c.id, "no longer relevant");
  let archived = await store.getContact(c.id);
  assert.equal(archived.status, "archived");
  assert.equal(archived.archivedReason, "no longer relevant");

  await store.restoreContact(c.id, "2031-06-01");
  const restored = await store.getContact(c.id);
  assert.equal(restored.status, "active");
  assert.equal(restored.nextFollowUpDate.slice(0, 10), "2031-06-01");
});

test("saveActivity -> listActivities -> updateActivityNote -> updateActivityPromise: real RPC round trip, INV-8 enforced", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamactivities", "a very good password 4");
  const contact = await store.saveContact({
    org: "Activity Org", contactName: "C", prong: "employer", status: "active", nextFollowUpDate: "2031-01-01",
  });

  await assert.rejects(
    () =>
      store.saveActivity({
        date: "2030-01-01", title: "Ghost link", prong: "employer", source: "manual",
        contactIds: ["00000000-0000-0000-0000-000000000099"],
      }),
    /contactIds must reference partners that exist/,
    "INV-8 must be enforced through the real adapter, not just the raw RPC"
  );

  const activity = await store.saveActivity({
    date: "2030-01-01", title: "Real link", prong: "employer", source: "manual",
    contactIds: [contact.id], notes: "seam test notes",
  });
  assert.equal(activity.notes, "seam test notes");

  const list = await store.listActivities();
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].contactIds, [contact.id]);

  const noted = await store.updateActivityNote(activity.id, "edited in place");
  assert.equal(noted.notes, "edited in place");

  const promised = await store.updateActivityPromise(activity.id, "call back next week", "2031-02-01", "open");
  assert.equal(promised.promiseStatus, "open");
  assert.equal(promised.promise, "call back next week");

  // S7: the projected promise reaches the contact via list_contacts.
  const contacts = await store.listContacts({ status: "active" });
  const projected = contacts.find((c) => c.id === contact.id);
  assert.equal(projected.promise, "call back next week", "the server-authoritative promise projection must reach the contact");
});

test("saveEvent -> listEvents -> getEvent -> deleteEvent: real RPC round trip, encrypted attendeeNames/notes", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamevents", "a very good password 5");
  const event = await store.saveEvent({
    name: "Seam Test Fair", eventDate: "2031-03-01", eventTime: "10:00",
    prongs: ["community", "school"], attendeeNames: "Walk-in one, Walk-in two",
    reminderLeadsMinutes: [1440, 0], notes: "a seam-test note",
  });
  assert.equal(event.attendeeNames, "Walk-in one, Walk-in two", "attendeeNames must decrypt correctly through the RPC");
  assert.deepEqual(event.prongs.sort(), ["community", "school"]);

  const fetched = await store.getEvent(event.id);
  assert.equal(fetched.notes, "a seam-test note");

  const list = await store.listEvents({ upcomingOnly: true });
  assert.equal(list.length, 1);

  await store.deleteEvent(event.id);
  const afterDelete = await store.getEvent(event.id);
  assert.equal(afterDelete, null);
});

test("ADJUDICATION ADJ-1: mergeDuplicateContact composes a Contact from the real (void-returning) RPC, matching the mock's shape", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seammerge", "a very good password 6");

  const older = await store.saveContact({
    org: "Duplicate Org", contactName: "Older Copy", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });
  // Ensure a real lastModified gap so field-wins is deterministic.
  await new Promise((r) => setTimeout(r, 10));
  const newer = await store.saveContact({
    org: "Duplicate Org", contactName: "Newer Copy", prong: "community", status: "active", nextFollowUpDate: "2031-02-01",
  });

  const result = await store.mergeDuplicateContact(older.id, newer.id);
  // The raw RPC returns VOID; SupabaseDataStore must still hand back a full
  // Contact object (re-fetch composition), exactly what migrationReview.js
  // already expects from the mock (Lysithea's open question 2, resolved).
  assert.ok(result && typeof result === "object", "must return a Contact object, not undefined/void");
  assert.equal(result.contactName, "Newer Copy", "most-recently-updated wins on fields (backend-spec-v3.md section 9)");

  const discarded = await store.getContact(older.id);
  assert.equal(discarded.status, "archived", "SF11: the discarded record is archived, never hard-deleted");
  assert.equal(discarded.archivedReason, "merged into a kept duplicate contact");

  const activeList = await store.listContacts({ status: "active" });
  assert.equal(activeList.length, 1, "only the kept contact remains active");
});

test("makeAttendeeAPartner: composes a Contact from the real (uuid-returning) RPC", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamattendee", "a very good password 7");
  const event = await store.saveEvent({
    name: "Attendee Fair", eventDate: "2031-04-01", eventTime: null,
    prongs: ["community"], attendeeNames: "Casey Q, Riley R",
  });

  const contact = await store.makeAttendeeAPartner(event.id, "Casey Q", {
    org: "Casey's Org", prong: "community", stage: "new", nextFollowUpDate: "2031-05-01",
  });
  assert.ok(contact && contact.id, "must return a full Contact, not a bare id");
  assert.equal(contact.contactName, "Casey Q");

  const updatedEvent = await store.getEvent(event.id);
  assert.equal(updatedEvent.attendeeNames, "Riley R", "the converted name must be spliced out of the freehand attendeeNames");
  assert.deepEqual(updatedEvent.attendeePartnerIds, [contact.id]);
});

test("exportAll -> wipeAll -> importAll: real snapshot-then-restore round trip via the RPC layer", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamwholestore", "a very good password 8");
  await store.saveContact({
    org: "Whole Store Org", contactName: "D", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });

  const exported = await store.exportAll();
  assert.equal(exported.contacts.length, 1);

  await store.wipeAll();
  const afterWipe = await store.listContacts({ status: "active" });
  assert.equal(afterWipe.length, 0);

  const imported = await store.importAll(exported);
  assert.equal(imported.contactsIngested, 1);
  const afterImport = await store.listContacts({ status: "active" });
  assert.equal(afterImport.length, 1);
  assert.equal(afterImport[0].contactName, "D");
});

test("H12 isolation, proven through the ADAPTER (not the raw RPC): one account's adapter can never read another account's contact", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const a = await signUpAndInit(backend, "seamisoa", "a very good password 9");
  const b = await signUpAndInit(backend, "seamisob", "a very good password 10");

  const bContact = await b.store.saveContact({
    org: "B Only Org", contactName: "Only B Should See This", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });

  // a.store always uses A's OWN workspaceId internally (resolved from A's
  // own session at init(), never caller-suppliable), so this is the real
  // shape of the adversarial case: A's adapter asking for an id that exists
  // in a DIFFERENT workspace.
  const crossRead = await a.store.getContact(bContact.id);
  assert.equal(crossRead, null, "A must never see B's contact, even by direct id");

  const aList = await a.store.listContacts({ status: "active" });
  assert.equal(aList.length, 0, "A's own list must not include B's data");
});

test("getSyncStatus: reflects real success/error from the last RPC call (simplified, non-outbox shape, named in the report)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamsync", "a very good password 11");
  let status = await store.getSyncStatus();
  assert.equal(status.state, "synced", "init()'s own table read does not go through _rpc, so state starts at the constructor default");

  await store.saveContact({
    org: "Sync Org", contactName: "E", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });
  status = await store.getSyncStatus();
  assert.equal(status.state, "synced");
  assert.ok(status.lastSyncedAt, "a successful write must stamp lastSyncedAt");
  assert.equal(status.pendingCount, 0, "no outbox exists this round; pendingCount is honestly always 0 (see the integration report)");
});

test("settings: direct table read/update round trip (no PII, no RPC)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "seamsettings", "a very good password 12");
  const settings = await store.getSettings();
  assert.equal(settings.schemaVersion, 4);
  assert.equal(settings.userName, "seamsettings", "handle_new_user seeds userName from the signup username");

  const updated = await store.saveSettings({ userName: "Renamed Navigator" });
  assert.equal(updated.userName, "Renamed Navigator");
});
