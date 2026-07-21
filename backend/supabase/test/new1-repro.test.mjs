// NEW-1 evidence: reproduces the exact BLOCKER-class bug Frederick's v3
// re-verify found (checklist item 15), and proves the fix that shipped in
// 0001_init.sql resolves it. Real local Postgres (pglite), not a
// hypothetical: this test creates a throwaway function that reproduces the
// ROUND-4 DRAFT's exact unqualified-call shape (before this build's fix),
// confirms it fails exactly the way Frederick predicted, then confirms the
// migration's ACTUAL encrypt_pii/decrypt_pii/generate_recovery_pin/
// get_or_create_feed_token (the fixed versions, applied from the real
// migration file) all succeed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asService } from "./harness.mjs";

test("NEW-1 repro: the round-4 draft's unqualified pgcrypto call pattern fails under search_path=''", async () => {
  const db = await createTestDb();
  await assert.rejects(
    db.exec(`
      create or replace function _repro_broken_encrypt(p text) returns bytea
      language sql volatile set search_path = '' as $$
        select pgp_sym_encrypt(p, get_pii_key(), 'cipher-algo=aes256');
      $$;
      select _repro_broken_encrypt('leak-test');
    `),
    /pgp_sym_encrypt|get_pii_key/,
    "expected the unqualified draft pattern to raise function-does-not-exist, matching Frederick's prediction"
  );
});

test("NEW-1 fix: the actual encrypt_pii/decrypt_pii in 0001_init.sql round-trip real ciphertext", async () => {
  const db = await createTestDb();
  await asService(db);
  const r = await db.query(`select public.encrypt_pii('a real secret') as ct;`);
  const ct = r.rows[0].ct;
  assert.ok(ct instanceof Uint8Array, "encrypt_pii must return bytea");
  assert.ok(ct.length > 0, "ciphertext must be non-empty");
  // Prove it is NOT the plaintext (a real encryption boundary, not a no-op).
  const asText = Buffer.from(ct).toString("utf8");
  assert.ok(!asText.includes("a real secret"), "ciphertext must not contain the plaintext verbatim");

  const r2 = await db.query(`select public.decrypt_pii($1) as pt;`, [ct]);
  assert.equal(r2.rows[0].pt, "a real secret", "decrypt_pii must recover the exact original plaintext");
});

test("NEW-1 fix: generate_recovery_pin (uses the fixed _random_alphabet_char) does not raise", async () => {
  const db = await createTestDb();
  const { userId } = await (async () => {
    await asService(db);
    const r = await db.query(
      `insert into auth.users (email, raw_user_meta_data) values ('pinuser@throughline.invalid', '{}'::jsonb) returning id;`
    );
    return { userId: r.rows[0].id };
  })();
  const { asUser } = await import("./harness.mjs");
  await asUser(db, userId);
  const r = await db.query(`select public.generate_recovery_pin() as pin;`);
  assert.equal(typeof r.rows[0].pin, "string");
  assert.equal(r.rows[0].pin.length, 13, "the ruling PIN length is 13 characters");
});

test("NEW-1 fix: get_or_create_feed_token (uses fixed extensions.gen_random_bytes/digest) does not raise", async () => {
  const db = await createTestDb();
  await asService(db);
  const u = await db.query(
    `insert into auth.users (email, raw_user_meta_data) values ('feeduser@throughline.invalid', '{}'::jsonb) returning id;`
  );
  const userId = u.rows[0].id;
  const ws = await db.query(`select workspace_id from workspace_members where user_id = $1;`, [userId]);
  const { asUser } = await import("./harness.mjs");
  await asUser(db, userId);
  const r = await db.query(`select public.get_or_create_feed_token($1) as token;`, [ws.rows[0].workspace_id]);
  assert.equal(typeof r.rows[0].token, "string");
  assert.equal(r.rows[0].token.length, 40, "20 raw bytes hex-encoded is 40 characters");
});

test("NEW-1: the false 'already schema-qualified' comment is gone from the migration file", async () => {
  const { readFileSync } = await import("node:fs");
  const path = new URL("../migrations/0001_init.sql", import.meta.url);
  const sql = readFileSync(path, "utf8");
  assert.ok(
    !sql.includes("resolve via pgcrypto's install schema which Postgres searches"),
    "the false N7 comment (SQL lines 740-744 in the round-4 draft) must be deleted, not just contradicted"
  );
});
