// Test harness: applies the real 0001_init.sql migration against a local
// pglite instance (real Postgres core + pgcrypto, compiled to WASM, no
// external DB server, no live Supabase project). This is NOT a full Supabase
// emulator. Four Supabase-managed pieces are STUBBED so the migration file
// can apply and its logic can be exercised; each stub's honesty scope is
// documented at its definition below and repeated in the build report:
//
//   auth      : auth.users + auth.uid()/auth.role() reading a session GUC.
//               Real shape (id/email/raw_user_meta_data), real behavior for
//               everything this migration touches.
//   vault     : vault.decrypted_secrets, a bare table seeded with one test
//               key. Proves the get_pii_key() -> encrypt_pii/decrypt_pii
//               wiring; does NOT prove the real Vault's access-grant model
//               (open-questions.md item 12.1, unchanged, still a live check).
//   pgsodium  : crypto_pwhash_str / crypto_pwhash_str_verify, a SHA-256-based
//               STUB, not real Argon2id. This tests CONTROL FLOW ONLY: that
//               verify_recovery_pin always calls the verify function on
//               every code path (known user wrong pin, known user right pin,
//               unknown user, user with no pin row) and never short-circuits
//               before it. It does NOT prove Argon2id timing/cost-parameter
//               behavior; that remains SHOULD-FIX 3 / open-questions 12.2,
//               a named live-project check.
//   storage   : storage.buckets / storage.objects / storage.foldername(),
//               enough to prove the bucket config and the three storage
//               policies' path-parsing logic (workspace-id-from-path) are
//               syntactically and logically correct. Does not prove the
//               real Storage service's file-size/mime enforcement.
//
// Everything else (pgcrypto, RLS, roles, triggers, PL/pgSQL, the REVOKE/
// GRANT boundary, SECURITY DEFINER semantics) is REAL Postgres core, not
// simulated, because pglite ships the genuine Postgres RLS/privilege engine.
//
// Also replicated here (not part of the migration file itself, by design):
// Supabase's platform-level default, `alter default privileges ... grant
// all on tables to anon, authenticated, service_role`, which is set once
// when a real Supabase project is created. The migration file assumes this
// default is already in place (it only REVOKEs from it); this harness sets
// it up explicitly so the REVOKE statements have something real to revoke
// and RLS policies are the layer actually under test, matching production.

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

function migrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort(); // numeric filename prefixes (0001_, 0002_, ...) sort in apply order
}

export async function createTestDb() {
  const db = new PGlite({ extensions: { pgcrypto } });

  await db.exec(`
    do $$ begin create role anon; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
    do $$ begin create role service_role; exception when duplicate_object then null; end $$;

    create schema if not exists extensions;
    create extension if not exists pgcrypto with schema extensions;

    create schema if not exists auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text unique,
      raw_user_meta_data jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create or replace function auth.uid() returns uuid
    language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create or replace function auth.role() returns text
    language sql stable as $$
      select current_setting('request.jwt.claim.role', true);
    $$;

    create schema if not exists vault;
    create table vault.decrypted_secrets (
      name text primary key,
      decrypted_secret text not null
    );
    insert into vault.decrypted_secrets (name, decrypted_secret)
      values ('throughline_pii_key', 'test-only-pii-key-not-a-real-secret-0123456789');

    create schema if not exists pgsodium;
    -- STUB, SHA-256-based, control-flow testing only (see file header).
    create or replace function pgsodium.crypto_pwhash_str(password text) returns text
    language sql volatile as $$
      select '$stub2id$' || salt || '$' || encode(extensions.digest(password || salt, 'sha256'), 'hex')
      from (select encode(extensions.gen_random_bytes(16), 'hex') as salt) s;
    $$;
    create or replace function pgsodium.crypto_pwhash_str_verify(hashed_password text, password text) returns boolean
    language plpgsql volatile as $$
    declare
      parts text[];
      salt text;
      expected text;
    begin
      parts := string_to_array(hashed_password, '$');
      if array_length(parts, 1) < 4 or parts[2] <> 'stub2id' then
        return false; -- malformed / not our stub format, mirrors a real
        -- parser rejecting an unrecognized encoded hash rather than raising
      end if;
      salt := parts[3];
      expected := parts[4];
      return encode(extensions.digest(password || salt, 'sha256'), 'hex') = expected;
    end; $$;

    create schema if not exists storage;
    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets(id),
      name text not null,
      owner uuid
    );
    create or replace function storage.foldername(name text) returns text[]
    language sql immutable as $$
      select case
        when array_length(string_to_array(name, '/'), 1) <= 1 then '{}'::text[]
        else (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
      end;
    $$;

    create publication supabase_realtime;

    -- Supabase's platform-level default privilege grant (see file header).
    alter default privileges in schema public
      grant select, insert, update, delete on tables to anon, authenticated, service_role;
    grant usage on schema public, extensions, auth, vault, pgsodium, storage
      to anon, authenticated, service_role;
    grant select, insert, update, delete on all tables in schema storage
      to anon, authenticated, service_role;
    grant select on all tables in schema auth to anon, authenticated, service_role;
  `);

  for (const file of migrationFiles()) {
    const migrationSql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await db.exec(migrationSql);
  }

  return db;
}

/** Runs queries as a given authenticated user (sets role + the auth.uid() GUC). */
export async function asUser(db, userId) {
  await db.exec(`set role authenticated;`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false);`, [userId]);
  await db.query(`select set_config('request.jwt.claim.role', 'authenticated', false);`);
}

/** Runs queries as the service role (bypasses RLS, matches a Postgres table owner / superuser in this harness). */
export async function asService(db) {
  await db.exec(`reset role;`);
  await db.query(`select set_config('request.jwt.claim.sub', '', false);`);
}

export async function createSignedUpUser(db, username) {
  await asService(db);
  const email = `${username.toLowerCase()}@throughline.invalid`;
  const r = await db.query(
    `insert into auth.users (email, raw_user_meta_data) values ($1, jsonb_build_object('username', $2::text)) returning id;`,
    [email, username]
  );
  const userId = r.rows[0].id;
  // handle_new_user() only fires via the on_auth_user_created trigger in a
  // real Postgres install (`after insert on auth.users`); pglite supports
  // triggers on any table including ones in a stub schema, so this exercises
  // the real trigger, not a re-implementation of it.
  const ws = await db.query(
    `select workspace_id from workspace_members where user_id = $1;`,
    [userId]
  );
  return { userId, email, workspaceId: ws.rows[0]?.workspace_id ?? null };
}
