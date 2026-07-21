// Exercises 0004_merge_field_wins_and_rate_limits.sql: the idempotency-key
// ambiguity fix (proving both functions now actually run), the field-wins
// merge, and the two rate-limit CHECK functions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, asService, createSignedUpUser } from "./harness.mjs";

async function makeContact(db, workspaceId, id, name, org = "Org") {
  await db.query(
    `select * from save_contact($1,$2,$3,$4,'','','', 'community','new','', null, '2031-01-01', '', '', 'active', '', null, null);`,
    [workspaceId, id, org, name]
  );
}

test("make_attendee_a_partner no longer raises 'column reference is ambiguous' (the pre-existing bug this migration fixes)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "mapfixuser");
  await asUser(db, userId);
  const eventId = "12121212-0000-0000-0000-000000000001";
  await db.query(
    `select * from save_event($1,$2,'Fair', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], 'Walkin Person', '{}'::int[], null, null, '', null);`,
    [workspaceId, eventId]
  );
  const r = await db.query(
    `select make_attendee_a_partner($1,$2,'Walkin Person','New Org','community','new','2031-01-01',gen_random_uuid()) as id;`,
    [workspaceId, eventId]
  );
  assert.ok(r.rows[0].id);
  const ev = await db.query(`select * from get_event($1,$2);`, [workspaceId, eventId]);
  assert.equal(ev.rows[0].attendee_names, "", "the converted name must be spliced out of the freehand field");
  assert.deepEqual(ev.rows[0].attendee_partner_ids, [r.rows[0].id]);
});

test("merge_duplicate_contact no longer raises 'column reference is ambiguous', and is idempotent", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "mergefixuser");
  await asUser(db, userId);
  const keepId = "13131313-0000-0000-0000-000000000001";
  const discardId = "13131313-0000-0000-0000-000000000002";
  await makeContact(db, workspaceId, keepId, "Keep Name");
  await makeContact(db, workspaceId, discardId, "Discard Name");
  const key = "13131313-0000-0000-0000-0000000000ff";
  await db.query(`select merge_duplicate_contact($1,$2,$3,$4);`, [workspaceId, keepId, discardId, key]);
  const discarded = await db.query(`select * from get_contact($1,$2);`, [workspaceId, discardId]);
  assert.equal(discarded.rows[0].status, "archived");

  // Idempotent replay must not error or re-archive-with-a-new-reason twice.
  await db.query(`select merge_duplicate_contact($1,$2,$3,$4);`, [workspaceId, keepId, discardId, key]);
});

test("merge_duplicate_contact: most-recently-updated-wins field merge (the newer record's org/name overwrite the older keep)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "mergewinsuser");
  await asUser(db, userId);
  const keepId = "14141414-0000-0000-0000-000000000001";
  const discardId = "14141414-0000-0000-0000-000000000002";
  await makeContact(db, workspaceId, keepId, "Older Name", "Older Org");
  // Give discard a strictly later last_modified by saving it AFTER keep.
  await makeContact(db, workspaceId, discardId, "Newer Name", "Newer Org");

  await db.query(`select merge_duplicate_contact($1,$2,$3,gen_random_uuid());`, [workspaceId, keepId, discardId]);

  const kept = await db.query(`select * from get_contact($1,$2);`, [workspaceId, keepId]);
  assert.equal(kept.rows[0].org, "Newer Org", "the NEWER (discard) record's fields must win on the kept row");
  assert.equal(kept.rows[0].contact_name, "Newer Name");
  assert.equal(kept.rows[0].status, "active", "the KEPT record's status must remain active regardless of field-merge direction");
});

test("merge_duplicate_contact: when keep is newer, keep's fields are NOT overwritten", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "mergekeepnewer");
  await asUser(db, userId);
  const discardId = "15151515-0000-0000-0000-000000000001";
  const keepId = "15151515-0000-0000-0000-000000000002";
  await makeContact(db, workspaceId, discardId, "Older Discard Name", "Older Discard Org");
  // keep saved SECOND, so keep is the newer record this time.
  await makeContact(db, workspaceId, keepId, "Newer Keep Name", "Newer Keep Org");

  await db.query(`select merge_duplicate_contact($1,$2,$3,gen_random_uuid());`, [workspaceId, keepId, discardId]);

  const kept = await db.query(`select * from get_contact($1,$2);`, [workspaceId, keepId]);
  assert.equal(kept.rows[0].org, "Newer Keep Org", "keep's own fields must survive when keep is the more recently updated record");
});

test("check_reset_rate_limit: not throttled under the threshold, throttled at 5 failed attempts, per-username only", async () => {
  const db = await createTestDb();
  await asService(db);
  for (let i = 0; i < 4; i++) {
    await db.query(`select record_password_reset_attempt('someuser', '1.2.3.4', false);`);
  }
  let r = await db.query(`select * from check_reset_rate_limit('someuser', '1.2.3.4');`);
  assert.equal(r.rows[0].throttled, false, "4 failures must not yet throttle");

  await db.query(`select record_password_reset_attempt('someuser', '1.2.3.4', false);`);
  r = await db.query(`select * from check_reset_rate_limit('someuser', '1.2.3.4');`);
  assert.equal(r.rows[0].throttled, true, "the 5th failure in the window must throttle");
  assert.ok(r.rows[0].retry_after_seconds > 0);
  assert.ok(r.rows[0].retry_after_seconds <= 3600, "backoff must be capped, never unbounded");

  // A DIFFERENT username from the SAME IP is not yet per-username throttled.
  const other = await db.query(`select * from check_reset_rate_limit('adifferentuser', '1.2.3.4');`);
  assert.equal(other.rows[0].throttled, false, "per-username throttle must not leak across usernames");
});

test("check_reset_rate_limit: unknown usernames throttle identically to known ones (SF6, no enumeration signal via the rate limiter itself)", async () => {
  const db = await createTestDb();
  await asService(db);
  for (let i = 0; i < 5; i++) {
    await db.query(`select record_password_reset_attempt('totally-unknown-username', '9.9.9.9', false);`);
  }
  const r = await db.query(`select * from check_reset_rate_limit('totally-unknown-username', '9.9.9.9');`);
  assert.equal(r.rows[0].throttled, true, "the rate limiter keys on the presented username string, resolution-blind");
});

test("check_reset_rate_limit: per-IP throttle catches a sweep across many different usernames", async () => {
  const db = await createTestDb();
  await asService(db);
  for (let i = 0; i < 20; i++) {
    await db.query(`select record_password_reset_attempt($1, '5.5.5.5', false);`, [`user${i}`]);
  }
  const r = await db.query(`select * from check_reset_rate_limit('user-not-tried-yet', '5.5.5.5');`);
  assert.equal(r.rows[0].throttled, true, "20 failed attempts from one IP across many usernames must trip the per-IP net");
  assert.equal(r.rows[0].reason, "per-ip throttle");
});

test("check_reset_rate_limit is locked to service_role (a client cannot call it directly)", async () => {
  const db = await createTestDb();
  const { userId } = await createSignedUpUser(db, "ratelimitclientuser");
  await asUser(db, userId);
  await assert.rejects(db.query(`select * from check_reset_rate_limit('x', 'y');`), /permission denied/);
});

test("check_admin_reset_rate_limit: flat cap at 3 resets per target per 24 hours, service-role only", async () => {
  const db = await createTestDb();
  const { userId: targetUserId } = await createSignedUpUser(db, "adminresettarget");
  await asService(db);
  for (let i = 0; i < 3; i++) {
    await db.query(`select record_admin_reset($1);`, [targetUserId]);
  }
  const r = await db.query(`select * from check_admin_reset_rate_limit($1);`, [targetUserId]);
  assert.equal(r.rows[0].throttled, true);

  const { userId } = await createSignedUpUser(db, "someotheruser");
  await asUser(db, userId);
  await assert.rejects(db.query(`select * from check_admin_reset_rate_limit($1);`, [userId]), /permission denied/);
});
