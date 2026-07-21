// Exercises 0005_feed_grant_and_security_notice.sql.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, asService, createSignedUpUser } from "./harness.mjs";

test("service_role can call decrypt_pii directly (needed by the webcal-feed Edge Function)", async () => {
  const db = await createTestDb();
  await asService(db);
  const ct = await db.query(`select encrypt_pii('a name') as ct;`);
  const pt = await db.query(`select decrypt_pii($1) as pt;`, [ct.rows[0].ct]);
  assert.equal(pt.rows[0].pt, "a name");
});

test("get_recent_security_notice/acknowledge_security_notice: shows once, self-scoped, then goes quiet", async () => {
  const db = await createTestDb();
  const { userId } = await createSignedUpUser(db, "noticeuser");

  await asService(db);
  await db.query(`select record_pin_reset($1);`, [userId]);

  await asUser(db, userId);
  const r1 = await db.query(`select * from get_recent_security_notice();`);
  assert.equal(r1.rows.length, 1);
  assert.equal(r1.rows[0].action, "auth.pin_reset");

  await db.query(`select acknowledge_security_notice($1);`, [r1.rows[0].notice_id]);
  const r2 = await db.query(`select * from get_recent_security_notice();`);
  assert.equal(r2.rows.length, 0, "an acknowledged notice must not resurface");
});

test("get_recent_security_notice never surfaces another user's notice", async () => {
  const db = await createTestDb();
  const { userId: victim } = await createSignedUpUser(db, "noticevictim");
  const { userId: attacker } = await createSignedUpUser(db, "noticeattacker");
  await asService(db);
  await db.query(`select record_pin_reset($1);`, [victim]);

  await asUser(db, attacker);
  const r = await db.query(`select * from get_recent_security_notice();`);
  assert.equal(r.rows.length, 0, "self-scoped to auth.uid(), must never leak another account's reset notice");
});
