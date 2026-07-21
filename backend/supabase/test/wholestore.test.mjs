// Exercises 0003_events_attachments_wholestore.sql: record/delete event
// attachment (idempotency + caps), export_workspace, wipe_workspace
// (snapshot-first), import_store_file (snapshot-first, all-or-nothing,
// upsert-by-id, migrate3to4_jsonb).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, createSignedUpUser } from "./harness.mjs";

test("record_event_attachment: idempotent replay returns the SAME id, does not create a second row", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "attachuser1");
  await asUser(db, userId);
  const eventId = "eeeeeeee-0000-0000-0000-000000000001";
  await db.query(
    `select * from save_event($1,$2,'Flyer Event', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], '', '{}'::int[], null, null, '', null);`,
    [workspaceId, eventId]
  );
  const key = "ffffffff-0000-0000-0000-000000000001";
  const first = await db.query(
    `select record_event_attachment($1,$2,'event-attachments/x/y/z.pdf','flyer.pdf','application/pdf',1000,$3) as id;`,
    [workspaceId, eventId, key]
  );
  const second = await db.query(
    `select record_event_attachment($1,$2,'event-attachments/x/y/z.pdf','flyer.pdf','application/pdf',1000,$3) as id;`,
    [workspaceId, eventId, key]
  );
  assert.equal(first.rows[0].id, second.rows[0].id);
  const count = await db.query(`select count(*)::int as n from event_attachments where workspace_id=$1 and event_id=$2;`, [workspaceId, eventId]);
  assert.equal(count.rows[0].n, 1, "a replayed idempotency key must not create a second row");
});

test("record_event_attachment: rejects a disallowed mime type and an oversized file", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "attachuser2");
  await asUser(db, userId);
  const eventId = "eeeeeeee-0000-0000-0000-000000000002";
  await db.query(
    `select * from save_event($1,$2,'Flyer Event', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], '', '{}'::int[], null, null, '', null);`,
    [workspaceId, eventId]
  );
  await assert.rejects(
    db.query(`select record_event_attachment($1,$2,'p','f.exe','application/x-msdownload',1000,gen_random_uuid());`, [workspaceId, eventId]),
    /allowlist/
  );
  await assert.rejects(
    db.query(`select record_event_attachment($1,$2,'p','f.pdf','application/pdf',20000000,gen_random_uuid());`, [workspaceId, eventId]),
    /10 MB/
  );
});

test("record_event_attachment: the 11th attachment for one event is rejected (Ruling B's UX cap)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "attachuser3");
  await asUser(db, userId);
  const eventId = "eeeeeeee-0000-0000-0000-000000000003";
  await db.query(
    `select * from save_event($1,$2,'Flyer Event', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], '', '{}'::int[], null, null, '', null);`,
    [workspaceId, eventId]
  );
  for (let i = 0; i < 10; i++) {
    await db.query(
      `select record_event_attachment($1,$2,$3,'f.pdf','application/pdf',1000,gen_random_uuid());`,
      [workspaceId, eventId, `event-attachments/x/y/${i}.pdf`]
    );
  }
  await assert.rejects(
    db.query(`select record_event_attachment($1,$2,'p','f.pdf','application/pdf',1000,gen_random_uuid());`, [workspaceId, eventId]),
    /10 attachments/
  );
});

test("delete_event_attachment returns the storage_path and removes the row", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "attachuser4");
  await asUser(db, userId);
  const eventId = "eeeeeeee-0000-0000-0000-000000000004";
  await db.query(
    `select * from save_event($1,$2,'Flyer Event', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], '', '{}'::int[], null, null, '', null);`,
    [workspaceId, eventId]
  );
  const created = await db.query(
    `select record_event_attachment($1,$2,'event-attachments/a/b/c.pdf','f.pdf','application/pdf',1000,gen_random_uuid()) as id;`,
    [workspaceId, eventId]
  );
  const r = await db.query(`select delete_event_attachment($1,$2) as path;`, [workspaceId, created.rows[0].id]);
  assert.equal(r.rows[0].path, "event-attachments/a/b/c.pdf");
  const count = await db.query(`select count(*)::int as n from event_attachments where id=$1;`, [created.rows[0].id]);
  assert.equal(count.rows[0].n, 0);
});

test("export_workspace round-trips decrypted PII and includes all four record kinds", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "exportuser");
  await asUser(db, userId);
  const contactId = "11111111-aaaa-0000-0000-000000000001";
  await db.query(
    `select * from save_contact($1,$2,'Org','Real Name','','real@example.org','555-2000','community','new','',null,'2031-01-01','','notes here','active','',null,null);`,
    [workspaceId, contactId]
  );
  const eventId = "11111111-aaaa-0000-0000-000000000002";
  await db.query(
    `select * from save_event($1,$2,'A Flyer Event', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], 'Some Attendee', '{60}'::int[], null, null, 'secret notes', null);`,
    [workspaceId, eventId]
  );
  const r = await db.query(`select export_workspace($1) as data;`, [workspaceId]);
  const data = r.rows[0].data;
  assert.equal(data.schemaVersion, 4);
  assert.equal(data.contacts.length, 1);
  assert.equal(data.contacts[0].contact_name, "Real Name", "export must return DECRYPTED PII, it is the owner's own backup");
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].attendee_names, "Some Attendee");
  assert.equal(data.events[0].notes, "secret notes");
});

test("wipe_workspace snapshots first (recoverable via read_snapshot) then deletes everything, leaving settings intact", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "wipeuser");
  await asUser(db, userId);
  const contactId = "22222222-bbbb-0000-0000-000000000001";
  await db.query(
    `select * from save_contact($1,$2,'Org','Wipe Me','','','','community','new','',null,'2031-01-01','','','active','',null,null);`,
    [workspaceId, contactId]
  );
  const snap = await db.query(`select wipe_workspace($1) as id;`, [workspaceId]);
  const contacts = await db.query(`select count(*)::int as n from contacts where workspace_id=$1;`, [workspaceId]);
  assert.equal(contacts.rows[0].n, 0, "wipe must delete all contacts");
  const settingsStillThere = await db.query(`select count(*)::int as n from settings where workspace_id=$1;`, [workspaceId]);
  assert.equal(settingsStillThere.rows[0].n, 1, "wipe must NOT delete settings/the account itself");

  const restored = await db.query(`select read_snapshot($1,$2) as data;`, [workspaceId, snap.rows[0].id]);
  assert.equal(restored.rows[0].data.contacts.length, 1, "the pre-wipe snapshot must contain the data that was about to be destroyed");
  assert.equal(restored.rows[0].data.contacts[0].contact_name, "Wipe Me");
});

test("import_store_file ingests contacts/activities/events losslessly (ids preserved), is idempotent, and migrates a schemaVersion-3 payload", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "importuser");
  await asUser(db, userId);
  const contactId = "33333333-cccc-0000-0000-000000000001";
  const activityId = "33333333-cccc-0000-0000-000000000002";
  // schemaVersion 3 payload, NO events key, exercising migrate3to4_jsonb.
  const payload = {
    schemaVersion: 3,
    contacts: [{
      id: contactId, org: "Imported Org", contactName: "Imported Name", jobTitle: "",
      email: "", phone: "", prong: "community", stage: "new", eventTag: "",
      nextFollowUpDate: "2031-09-01", nextActionText: "", notes: "", status: "active",
      archivedReason: "",
    }],
    activities: [{
      id: activityId, date: "2031-01-15", title: "Imported Activity", prong: "community",
      eventTag: "", preEts: false, status: "completed", partnerTypes: [], reportParagraph: "",
      pasteTarget: "", assignee: "niko", source: "manual", notes: "", contactIds: [contactId],
      promise: "", promiseDueDate: null, promiseStatus: "none",
    }],
  };
  const key1 = "44444444-0000-0000-0000-000000000001";
  const r1 = await db.query(`select import_store_file($1,$2::jsonb,$3) as result;`, [workspaceId, JSON.stringify(payload), key1]);
  assert.equal(r1.rows[0].result.contactsIngested, 1);
  assert.equal(r1.rows[0].result.activitiesIngested, 1);
  assert.equal(r1.rows[0].result.eventsIngested, 0);

  const c = await db.query(`select * from get_contact($1,$2);`, [workspaceId, contactId]);
  assert.equal(c.rows[0].contact_name, "Imported Name", "the imported contact must be ID-PRESERVED and decrypt correctly");
  const a = await db.query(`select * from get_activity($1,$2);`, [workspaceId, activityId]);
  assert.equal(a.rows[0].title, "Imported Activity");
  assert.deepEqual(a.rows[0].contact_ids, [contactId]);

  // Idempotent replay: same key must not re-ingest or error.
  const r2 = await db.query(`select import_store_file($1,$2::jsonb,$3) as result;`, [workspaceId, JSON.stringify(payload), key1]);
  assert.deepEqual(r2.rows[0].result, r1.rows[0].result);

  // A pre-import snapshot must exist and be readable.
  const snapId = r1.rows[0].result.snapshotId;
  const restored = await db.query(`select read_snapshot($1,$2) as data;`, [workspaceId, snapId]);
  assert.ok(restored.rows[0].data, "the pre-import snapshot must be readable (it is taken of the PRE-migration payload, before this import touched the workspace)");
});

test("import_store_file is all-or-nothing: a bad record rolls back the whole call, nothing partially applies", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "importfailuser");
  await asUser(db, userId);
  const goodId = "55555555-0000-0000-0000-000000000001";
  const badActivityId = "55555555-0000-0000-0000-000000000002";
  const payload = {
    schemaVersion: 4,
    contacts: [{
      id: goodId, org: "Good Org", contactName: "Good Name", jobTitle: "", email: "", phone: "",
      prong: "community", stage: "new", eventTag: "", nextFollowUpDate: "2031-09-01",
      nextActionText: "", notes: "", status: "active", archivedReason: "",
    }],
    activities: [{
      // References a contactId that does not exist -> INV-8 rejection.
      id: badActivityId, date: "2031-01-15", title: "Bad Activity", prong: "community",
      eventTag: "", preEts: false, status: "completed", partnerTypes: [], reportParagraph: "",
      pasteTarget: "", assignee: "niko", source: "manual", notes: "",
      contactIds: ["99999999-0000-0000-0000-000000000000"],
      promise: "", promiseDueDate: null, promiseStatus: "none",
    }],
    events: [],
  };
  await assert.rejects(
    db.query(`select import_store_file($1,$2::jsonb,gen_random_uuid()) as result;`, [workspaceId, JSON.stringify(payload)]),
    /contactIds must reference partners that exist/
  );
  const c = await db.query(`select count(*)::int as n from contacts where workspace_id=$1 and id=$2;`, [workspaceId, goodId]);
  assert.equal(c.rows[0].n, 0, "the GOOD contact must NOT have been left behind by a call that ultimately failed (all-or-nothing)");
});
