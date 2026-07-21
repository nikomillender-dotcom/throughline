// Evidence for the three SHOULD-FIX carry-alongs named in the build brief
// (Frederick's v3 re-verify section 6): PIN length reconciled to 13, the
// dummy-hash parse guarantee, and the LWW conflict signal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, asService, createSignedUpUser } from "./harness.mjs";

test("SHOULD-FIX 1: recovery PIN is 13 characters everywhere on the backend (no 12-char fold)", async () => {
  const db = await createTestDb();
  const { userId } = await createSignedUpUser(db, "pinlenuser");
  await asUser(db, userId);
  for (let i = 0; i < 5; i++) {
    const r = await db.query(`select public.generate_recovery_pin() as pin;`);
    assert.equal(r.rows[0].pin.length, 13, `attempt ${i}: PIN must be exactly 13 characters`);
    // 31-symbol unambiguous alphabet, unambiguous per Ruling A (no 0/O/1/I/L)
    assert.match(r.rows[0].pin, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{13}$/);
  }
});

test("SHOULD-FIX 3: the dummy_hash constant is a real Argon2id-shaped PHC string with a 32-byte digest", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  const m = sql.match(/dummy_hash constant text := '(\$argon2id\$[^']+)'/);
  assert.ok(m, "dummy_hash constant must be present");
  const hash = m[1];
  const parts = hash.split("$");
  // ['', 'argon2id', 'v=19', 'm=65536,t=2,p=1', salt, digest]
  assert.equal(parts[1], "argon2id");
  assert.equal(parts[3], "m=65536,t=2,p=1", "params must be in libsodium's canonical m,t,p order");
  const saltBytes = Buffer.from(parts[4], "base64");
  const digestBytes = Buffer.from(parts[5], "base64");
  assert.equal(saltBytes.length, 16, "libsodium crypto_pwhash_str salt is 16 bytes");
  assert.equal(digestBytes.length, 32, "crypto_pwhash_str digest is 32 bytes (the round-4 draft's hand-built dummy was 24, wrong)");

  // Confirm it was actually produced by a real Argon2id computation, not a
  // hand-built fake string: recompute with the documented plaintext/params
  // and confirm it verifies via node-argon2 (using the ACTUAL salt bytes
  // embedded in the shipped constant, argon2.hash's raw path).
  const argon2 = (await import("argon2")).default;
  const ok = await argon2.verify(
    // reorder back to node-argon2's own expected "m,p,t" reading order is
    // unnecessary; node-argon2's verify() parses standard PHC regardless of
    // t/p ordering (already exercised when this hash was generated).
    hash,
    "throughline-dummy-pin-verify-constant-not-a-real-secret"
  );
  assert.equal(ok, true, "dummy_hash must verify against its documented fixed plaintext: it is a REAL argon2id hash, not a placeholder string");
});

test("SHOULD-FIX 2: save_contact reports applied=true and the new last_modified on a fresh insert", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "lwwuser1");
  await asUser(db, userId);
  const id = "11111111-1111-1111-1111-111111111111";
  const r = await db.query(
    `select * from save_contact($1,$2,'Org A','Jane Doe','Director','jane@example.org','555-1000',
       'community','new','', null, current_date + 7, 'follow up', 'notes here', 'active', '', null, null);`,
    [workspaceId, id]
  );
  assert.equal(r.rows[0].applied, true);
  assert.ok(r.rows[0].current_last_modified, "must return a last_modified timestamp");
});

test("SHOULD-FIX 2: save_contact reports applied=false and the SERVER's current last_modified on a stale expected_last_modified, and does not clobber the row", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "lwwuser2");
  await asUser(db, userId);
  const id = "22222222-2222-2222-2222-222222222222";
  const first = await db.query(
    `select * from save_contact($1,$2,'Org B','Original Name','','','', 'community','new','', null, current_date + 7, '', '', 'active', '', null, null);`,
    [workspaceId, id]
  );
  const staleTimestamp = first.rows[0].current_last_modified;

  // A second write with the CORRECT expected_last_modified should apply and
  // change the name.
  const second = await db.query(
    `select * from save_contact($1,$2,'Org B','Updated Name','','','', 'community','new','', null, current_date + 7, '', '', 'active', '', null, $3);`,
    [workspaceId, id, staleTimestamp]
  );
  assert.equal(second.rows[0].applied, true);

  // A third write using the NOW-STALE first timestamp must be rejected, not
  // silently succeed, and must not overwrite "Updated Name".
  const third = await db.query(
    `select * from save_contact($1,$2,'Org B','Clobbering Name','','','', 'community','new','', null, current_date + 7, '', '', 'active', '', null, $3);`,
    [workspaceId, id, staleTimestamp]
  );
  assert.equal(third.rows[0].applied, false, "a stale expected_last_modified must be reported as NOT applied");
  assert.equal(third.rows[0].current_last_modified.getTime(), second.rows[0].current_last_modified.getTime(),
    "the reported current_last_modified must be the server's real current value, not echoed input");

  // decrypt_pii is EXECUTE-revoked from authenticated (by design, the
  // encryption boundary), so read back through the real list_contacts RPC
  // path rather than calling the internal helper directly.
  const check = await db.query(
    `select contact_name from list_contacts($1) where id = $2;`,
    [workspaceId, id]
  );
  assert.equal(check.rows[0].contact_name, "Updated Name", "the stale write must not have clobbered the row");
});

test("SHOULD-FIX 2: save_event rejects a stale write and does NOT partially sync join rows against it", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "lwweventuser");
  await asUser(db, userId);
  const eventId = "33333333-3333-3333-3333-333333333333";
  const partnerId = "44444444-4444-4444-4444-444444444444";
  await db.query(
    `select * from save_contact($1,$2,'Partner Org','','','','', 'community','new','', null, current_date + 7, '', '', 'active', '', null, null);`,
    [workspaceId, partnerId]
  );
  const first = await db.query(
    `select * from save_event($1,$2,'Kickoff', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], 'Some Attendee', '{1440}'::int[], null, null, 'notes', null);`,
    [workspaceId, eventId]
  );
  const staleTs = first.rows[0].current_last_modified;

  // Advance last_modified with a correctly-scoped update.
  await db.query(
    `select * from save_event($1,$2,'Kickoff v2', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], 'Some Attendee', '{1440}'::int[], null, null, 'notes', $3);`,
    [workspaceId, eventId, staleTs]
  );

  // Now attempt a stale write that ALSO tries to attach a new partner.
  const rejected = await db.query(
    `select * from save_event($1,$2,'Kickoff CLOBBER', current_date, null, array['community']::prong[], array[$3]::uuid[], '{}'::uuid[], 'Some Attendee', '{1440}'::int[], null, null, 'notes', $4);`,
    [workspaceId, eventId, partnerId, staleTs]
  );
  assert.equal(rejected.rows[0].applied, false);

  const partnerLinks = await db.query(
    `select count(*)::int as n from event_partners where workspace_id = $1 and event_id = $2;`,
    [workspaceId, eventId]
  );
  assert.equal(partnerLinks.rows[0].n, 0, "a rejected event write must not sync join rows either (no partial write)");

  const nameCheck = await db.query(`select name from events where workspace_id = $1 and id = $2;`, [workspaceId, eventId]);
  assert.equal(nameCheck.rows[0].name, "Kickoff v2", "the rejected write must not have clobbered the event name");
});
