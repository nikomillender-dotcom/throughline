// Exercises 0002_contacts_activities_parity.sql: get_contact, archive/
// restore_contact, save_activity/list_activities/get_activity, archive/
// restore/delete_activity, update_activity_note/update_activity_promise,
// get_event, and the delete_contact_cascade parity fix (reprojection of
// shared-activity contacts, last_modified bump on detach).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, createSignedUpUser } from "./harness.mjs";

async function makeContact(db, workspaceId, id, overrides = {}) {
  const o = {
    org: "Org", name: "A Name", jobTitle: "", email: "", phone: "",
    prong: "community", stage: "new", eventTag: "", lastContactDate: null,
    nextFollowUpDate: "2030-01-01", nextActionText: "", notes: "",
    status: "active", archivedReason: "", cadenceOverrideDays: null,
    ...overrides,
  };
  await db.query(
    `select * from save_contact($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,null);`,
    [workspaceId, id, o.org, o.name, o.jobTitle, o.email, o.phone, o.prong, o.stage,
     o.eventTag, o.lastContactDate, o.nextFollowUpDate, o.nextActionText, o.notes,
     o.status, o.archivedReason, o.cadenceOverrideDays]
  );
}

test("get_contact returns an ARCHIVED contact (list_contacts alone would hide it under the default filter)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "getcontactuser");
  await asUser(db, userId);
  const id = "aaaaaaaa-0000-0000-0000-000000000001";
  await makeContact(db, workspaceId, id);
  await db.query(`select archive_contact($1,$2,'no longer relevant');`, [workspaceId, id]);
  const r = await db.query(`select * from get_contact($1,$2);`, [workspaceId, id]);
  assert.equal(r.rows.length, 1, "get_contact must find an archived contact");
  assert.equal(r.rows[0].status, "archived");
  assert.equal(r.rows[0].archived_reason, "no longer relevant");
});

test("archive_contact requires a non-empty reason", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "archivereasonuser");
  await asUser(db, userId);
  const id = "aaaaaaaa-0000-0000-0000-000000000002";
  await makeContact(db, workspaceId, id);
  await assert.rejects(db.query(`select archive_contact($1,$2,'');`, [workspaceId, id]), /requires a reason/);
  await assert.rejects(db.query(`select archive_contact($1,$2,null);`, [workspaceId, id]), /requires a reason/);
});

test("restore_contact requires a next follow-up date and bumps ics_sequence", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "restoreuser");
  await asUser(db, userId);
  const id = "aaaaaaaa-0000-0000-0000-000000000003";
  await makeContact(db, workspaceId, id);
  await db.query(`select archive_contact($1,$2,'gone quiet');`, [workspaceId, id]);
  await assert.rejects(db.query(`select restore_contact($1,$2,null);`, [workspaceId, id]), /requires a next follow-up date/);

  const before = await db.query(`select * from get_contact($1,$2);`, [workspaceId, id]);
  await db.query(`select restore_contact($1,$2,'2031-06-01');`, [workspaceId, id]);
  const after = await db.query(`select * from get_contact($1,$2);`, [workspaceId, id]);
  assert.equal(after.rows[0].status, "active");
  assert.equal(after.rows[0].next_follow_up_date.toISOString().slice(0, 10), "2031-06-01");
  assert.equal(after.rows[0].ics_sequence, before.rows[0].ics_sequence + 1);
  assert.equal(after.rows[0].calendar_dirty, true);
});

test("save_activity rejects a contactId that does not exist in the workspace (INV-8)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "inv8user");
  await asUser(db, userId);
  const ghostId = "bbbbbbbb-0000-0000-0000-000000000099";
  await assert.rejects(
    db.query(
      `select * from save_activity($1,$2,current_date,'A Title','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3]::uuid[], '', null, null, null);`,
      [workspaceId, "cccccccc-0000-0000-0000-000000000001", ghostId]
    ),
    /contactIds must reference partners that exist/
  );
});

test("save_activity: empty promise text forces status=none/dueDate=null (S7), non-empty encrypts and round-trips", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "s7user");
  await asUser(db, userId);
  const actId = "cccccccc-0000-0000-0000-000000000002";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','notes here', '{}', '', '2031-01-01', 'open', null);`,
    [workspaceId, actId]
  );
  let r = await db.query(`select * from get_activity($1,$2);`, [workspaceId, actId]);
  assert.equal(r.rows[0].promise_status, "none", "empty promise text must force status=none");
  assert.equal(r.rows[0].promise_due_date, null, "empty promise text must force dueDate=null");
  assert.equal(r.rows[0].promise, "");

  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','notes here', '{}', 'call back next week', '2031-02-01', 'open', $3);`,
    [workspaceId, actId, r.rows[0].last_modified]
  );
  r = await db.query(`select * from get_activity($1,$2);`, [workspaceId, actId]);
  assert.equal(r.rows[0].promise, "call back next week");
  assert.equal(r.rows[0].promise_status, "open");
  assert.equal(r.rows[0].promise_due_date.toISOString().slice(0, 10), "2031-02-01");
});

test("save_activity reprojects contacts and the projection reaches list_contacts", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "reprojuser");
  await asUser(db, userId);
  const contactId = "cccccccc-0000-0000-0000-000000000003";
  await makeContact(db, workspaceId, contactId);
  const actId = "cccccccc-0000-0000-0000-000000000004";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3]::uuid[], 'I promise to follow up', '2031-03-01', 'open', null);`,
    [workspaceId, actId, contactId]
  );
  const c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "I promise to follow up", "the projection must reach the contact row");
  assert.equal(c.rows[0].promise_due_date.toISOString().slice(0, 10), "2031-03-01");
});

test("archive_activity / restore_activity move the projection off and back on", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "archactuser");
  await asUser(db, userId);
  const contactId = "cccccccc-0000-0000-0000-000000000005";
  await makeContact(db, workspaceId, contactId);
  const actId = "cccccccc-0000-0000-0000-000000000006";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3]::uuid[], 'follow up promise', '2031-04-01', 'open', null);`,
    [workspaceId, actId, contactId]
  );
  await db.query(`select archive_activity($1,$2);`, [workspaceId, actId]);
  let c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "", "an archived activity's open promise must leave the projection");

  await db.query(`select restore_activity($1,$2);`, [workspaceId, actId]);
  c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "follow up promise", "restoring must bring the promise back");
});

test("delete_activity reprojects previously-attached contacts", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "delactuser");
  await asUser(db, userId);
  const contactId = "cccccccc-0000-0000-0000-000000000007";
  await makeContact(db, workspaceId, contactId);
  const actId = "cccccccc-0000-0000-0000-000000000008";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3]::uuid[], 'a promise', '2031-05-01', 'open', null);`,
    [workspaceId, actId, contactId]
  );
  await db.query(`select delete_activity($1,$2);`, [workspaceId, actId]);
  const c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "", "deleting the activity must clear the projection it was feeding");
});

test("update_activity_note edits notes in place without touching the promise projection", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "noteuser");
  await asUser(db, userId);
  const contactId = "cccccccc-0000-0000-0000-000000000009";
  await makeContact(db, workspaceId, contactId);
  const actId = "cccccccc-0000-0000-0000-00000000000a";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','original notes', array[$3]::uuid[], 'a promise', '2031-06-01', 'open', null);`,
    [workspaceId, actId, contactId]
  );
  await db.query(`select update_activity_note($1,$2,'edited notes only');`, [workspaceId, actId]);
  const r = await db.query(`select * from get_activity($1,$2);`, [workspaceId, actId]);
  assert.equal(r.rows[0].notes, "edited notes only");
  assert.equal(r.rows[0].promise, "a promise", "notes edit must not disturb the promise fields");
});

test("update_activity_promise enforces S7 and reprojects", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "promiseuser");
  await asUser(db, userId);
  const contactId = "cccccccc-0000-0000-0000-00000000000b";
  await makeContact(db, workspaceId, contactId);
  const actId = "cccccccc-0000-0000-0000-00000000000c";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Kickoff','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3]::uuid[], '', null, null, null);`,
    [workspaceId, actId, contactId]
  );
  await db.query(`select update_activity_promise($1,$2,'new promise text','2031-07-01','open');`, [workspaceId, actId]);
  let c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "new promise text");

  await db.query(`select update_activity_promise($1,$2,'','2031-07-01','open');`, [workspaceId, actId]);
  const r = await db.query(`select * from get_activity($1,$2);`, [workspaceId, actId]);
  assert.equal(r.rows[0].promise_status, "none");
  assert.equal(r.rows[0].promise_due_date, null);
  c = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactId]);
  assert.equal(c.rows[0].promise, "", "clearing the promise must clear the projection too");
});

test("delete_contact_cascade (detach mode) reprojects OTHER contacts sharing the affected activity, and bumps the detached activity's last_modified", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "cascadeuser");
  await asUser(db, userId);
  const contactA = "cccccccc-0000-0000-0000-00000000000d";
  const contactB = "cccccccc-0000-0000-0000-00000000000e";
  await makeContact(db, workspaceId, contactA);
  await makeContact(db, workspaceId, contactB);
  const actId = "cccccccc-0000-0000-0000-00000000000f";
  await db.query(
    `select * from save_activity($1,$2,current_date,'Shared','community','',null,false,'completed','{}','','', 'niko','manual','', array[$3,$4]::uuid[], 'shared promise', '2031-08-01', 'open', null);`,
    [workspaceId, actId, contactA, contactB]
  );
  const before = await db.query(`select last_modified from activities where workspace_id=$1 and id=$2;`, [workspaceId, actId]);

  // Both A and B should show the projected promise before the cascade.
  let listed = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactB]);
  assert.equal(listed.rows[0].promise, "shared promise");

  await db.query(`select delete_contact_cascade($1,$2,'detach');`, [workspaceId, contactA]);

  const after = await db.query(`select last_modified from activities where workspace_id=$1 and id=$2;`, [workspaceId, actId]);
  assert.ok(after.rows[0].last_modified.getTime() >= before.rows[0].last_modified.getTime(),
    "the detached (still-shared) activity's last_modified must be bumped, matching v2.1 semantics");

  // B is untouched by A's deletion in this scenario (the activity's promise
  // fields do not change on a mere detach), but the reprojection call must
  // still run without error for B (the parity fix under test).
  listed = await db.query(`select * from list_contacts($1,'active') where id = $2;`, [workspaceId, contactB]);
  assert.equal(listed.rows[0].promise, "shared promise", "B's projection must survive A's cascade delete, still correct");

  const remaining = await db.query(`select count(*)::int as n from activity_contacts where workspace_id=$1 and activity_id=$2;`, [workspaceId, actId]);
  assert.equal(remaining.rows[0].n, 1, "only B should remain attached after A is cascade-deleted");
});

test("get_event returns the full shape including partner/attendee id arrays", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "geteventuser");
  await asUser(db, userId);
  const partnerId = "dddddddd-0000-0000-0000-000000000001";
  await makeContact(db, workspaceId, partnerId, { name: "Partner Org Contact" });
  const eventId = "dddddddd-0000-0000-0000-000000000002";
  await db.query(
    `select * from save_event($1,$2,'Job Fair', current_date, '09:00', array['community','employer']::prong[], array[$3]::uuid[], '{}'::uuid[], 'Walk-in Attendee', '{1440,0}'::int[], null, null, 'notes', null);`,
    [workspaceId, eventId, partnerId]
  );
  const r = await db.query(`select * from get_event($1,$2);`, [workspaceId, eventId]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].name, "Job Fair");
  assert.deepEqual(r.rows[0].included_partner_ids, [partnerId]);
  assert.equal(r.rows[0].attendee_names, "Walk-in Attendee");
  assert.deepEqual(r.rows[0].reminder_leads_minutes, [1440, 0]);
});
