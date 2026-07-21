# Throughline v3 ACCOUNTS backend (Supabase)

Built by Hubert (Back-End Specialist, Coding Wing) from `backend-spec-v3.md`
on the project blackboard. This is a NEW backend generation alongside the
shipped v1/v2.1 self-hosted Node backend at `backend/` (which stays as-is,
it rides into the v3 release unchanged): Postgres + Supabase Auth + RLS +
Storage + Edge Functions, matching backend-spec-v3.md's explicit backend
assumption.

No live Supabase project exists. Everything here is either verified against
a local pglite (real Postgres core + pgcrypto, compiled to WASM, no external
DB server) or named honestly as reasoned-not-executed. See "Verification
posture" below for the exact line between the two.

## Run it (standalone, no live project needed)

```
cd backend/supabase
npm install
npm test           # 45 tests, node --test, real local Postgres via pglite
npm run demo       # standalone fixture walkthrough (signup, import, export)
```

## File map

```
backend/supabase/
  migrations/            0001..0006, applied in filename order (see below)
  functions/              four Edge Functions (Deno), see "Edge Functions"
  contracts/THL-CONTRACT-v3.ts   the frozen contract, verbatim, never edited
  fixtures/               two StoreFile-shaped JSON fixtures
  scripts/demo-fixture-walkthrough.mjs   standalone RPC walkthrough
  test/                   45 tests against a local pglite Postgres
  README.md               this file
  tsconfig.edge.json      strict tsc --noEmit config for the Edge Functions
```

## Migrations, in order, what each does

| File | Adds |
|---|---|
| `0001_init.sql` | The full schema brought in from the round-4 draft (`v3-accounts/backend/0001_init_DRAFT.sql` on the blackboard, which stays the untouched archive), with Frederick's NEW-1 fix applied as the FIRST change (mandatory pre-first-run correction, landed before any feature work per the build brief). Tables, RLS, `is_workspace_member`, encryption core, recovery PIN mechanism, events schema, `save_contact`/`list_contacts`/`save_event`/`list_events`/`delete_event`, snapshots, feed tokens. |
| `0002_contacts_activities_parity.sql` | Full contacts/activities CRUD RPC parity with the shipped v2.1 backend (`get_contact`, `archive_contact`, `restore_contact`, `save_activity`, `list_activities`, `get_activity`, `archive_activity`, `restore_activity`, `delete_activity`, `update_activity_note`, `update_activity_promise`, `get_event`), plus a `delete_contact_cascade` parity fix (flipped to SECURITY DEFINER). |
| `0003_events_attachments_wholestore.sql` | `record_event_attachment`/`delete_event_attachment`, `export_workspace`/`wipe_workspace`/`import_store_file` (the exportAll/wipeAll/importAll trio), `migrate3to4_jsonb`. |
| `0004_merge_field_wins_and_rate_limits.sql` | Fixes a pre-existing `functionname.paramname` ambiguity bug in `merge_duplicate_contact`/`make_attendee_a_partner` (inherited from the round-4 draft, same defect class as NEW-1, never exercised until this round's tests), adds the most-recently-updated-wins field merge, and two rate-limit CHECK functions (H8, SF12). |
| `0005_feed_grant_and_security_notice.sql` | `decrypt_pii` granted to `service_role` (the webcal feed needs it), SF6's security-notice RPC pair. |
| `0006_governance_sweep_fix.sql` | Closes a real gap found while compiling the sweep table below: `audit_pii_softflag` had neither a guard nor a revoke. |

**Rollback story:** every migration is additive (new tables/functions/columns/
grants) except `0004`'s two `DROP FUNCTION` statements, which immediately
recreate the same function with a corrected signature in the same
transaction-equivalent script (Postgres DDL is transactional; a migration
tool applying this file atomically leaves no window where the function is
missing). No migration in this set DROPs a table or a column, and no
migration in this set deletes data. If a migration needs to be rolled back
on a live project, the safe path is: restore from the platform's point-in-
time recovery (Supabase's standard mechanism) rather than a hand-written
down-migration, which was not written for any file here (matching this
codebase's stated house policy in `backend/src/db/schemaMigrationV2.js`'s
own header: never a destructive-shaped rollback, prefer restoring from a
known-good snapshot).

## Endpoint-by-endpoint: the frozen DataStore/AuthStore contract, satisfied

Every v3-ADDED method from `THL-CONTRACT-v3.ts`. The 21 v2.1 methods are
unchanged in shape but now backed by Postgres RPCs/RLS instead of the old
HTTP routes; mapped too, since `SupabaseDataStore` must implement all of
them (integration-overview-v3.md section 3).

| Contract method | Backed by |
|---|---|
| `AuthStore.getSession` | `supabase.auth.getSession()` (client SDK, adapter-side, no backend artifact) |
| `AuthStore.signUp` | `supabase.auth.signUp()` (synthetic email) -> `handle_new_user` trigger -> `generate_recovery_pin()` RPC |
| `AuthStore.signIn` | `supabase.auth.signInWithPassword()` (native Supabase Auth) |
| `AuthStore.signOut` | `supabase.auth.signOut({ scope })` (native) |
| `AuthStore.resetPasswordWithPin` | Edge Function `reset-password` -> `check_reset_rate_limit`, `verify_recovery_pin`, Admin API, `record_pin_reset` |
| `AuthStore.regenerateRecoveryPin` | `generate_recovery_pin()` RPC (signed-in, self-scoped) |
| `AuthStore.subscribeAuth` | `supabase.auth.onAuthStateChange()` (client SDK, adapter-side) |
| `DataStore.listContacts` / `getContact` | `list_contacts` / `get_contact` RPCs |
| `DataStore.saveContact` | `save_contact` RPC |
| `DataStore.archiveContact` / `restoreContact` | `archive_contact` / `restore_contact` RPCs |
| `DataStore.deleteContact` | `delete_contact_cascade` RPC |
| `DataStore.listActivities` | `list_activities` RPC |
| `DataStore.saveActivity` | `save_activity` RPC |
| `DataStore.archiveActivity` / `restoreActivity` / `deleteActivity` | `archive_activity` / `restore_activity` / `delete_activity` RPCs |
| `DataStore.updateActivityNote` | `update_activity_note` RPC |
| `DataStore.updateActivityPromise` | `update_activity_promise` RPC |
| `DataStore.getSettings` / `saveSettings` | direct `settings` table read/update (RLS `settings_rw_member`, plaintext, no PII) |
| `DataStore.exportAll` | `export_workspace` RPC |
| `DataStore.importAll` | `import_store_file` RPC (see honest scope note below) |
| `DataStore.wipeAll` | `wipe_workspace` RPC |
| `DataStore.subscribe` | Supabase Realtime (`postgres_changes` on the publication `0001_init.sql` adds `contacts`/`activities`/`events`/`settings` to; Realtime AUTHORIZATION itself is a live-project verification item, not provable locally, see below) |
| `DataStore.listEvents` / `getEvent` | `list_events` / `get_event` RPCs |
| `DataStore.saveEvent` | `save_event` RPC |
| `DataStore.deleteEvent` | `delete_event` RPC |
| `DataStore.listEventAttachments` | direct `event_attachments` table read (RLS-open to workspace members) |
| `DataStore.addEventAttachment` | Edge Function `event-attachment-upload` -> `record_event_attachment` RPC |
| `DataStore.getEventAttachmentUrl` | `supabase.storage.from('event-attachments').createSignedUrl()` (client SDK, adapter-side; the bucket is private, `public=false`) |
| `DataStore.deleteEventAttachment` | `delete_event_attachment` RPC (returns `storage_path`; the adapter/Edge Function must also remove the Storage object, SQL cannot) |
| `DataStore.makeAttendeeAPartner` | `make_attendee_a_partner` RPC |
| `DataStore.getSyncStatus` / `subscribeSync` | adapter-side (local-first outbox state), no backend artifact |
| webcal feed | Edge Function `webcal-feed` |
| admin reset (F11, out-of-contract) | Edge Function `admin-reset` |
| SF6 security notice (out-of-contract, matching the v1/v2 `GET /api/migration/last-result` precedent) | `get_recent_security_notice()` / `acknowledge_security_notice()` RPCs |

## Security posture, what is actually implemented

- **Encryption at rest (Vault + pgcrypto):** `encrypt_pii`/`decrypt_pii` wrap
  `pgp_sym_encrypt`/`pgp_sym_decrypt`, key from `get_pii_key()` (Vault-backed,
  EXECUTE-locked). Encrypted columns: `contacts.contact_name_enc/email_enc/
  phone_enc/notes_enc/promise_enc`, `activities.notes_enc/promise_enc`,
  `events.attendee_names_enc/notes_enc`. Proven by real ciphertext round-trip
  in `test/new1-repro.test.mjs` (not the plaintext, verified byte-for-byte).
- **The RPC write path IS the authorization boundary (H12).** Direct client
  INSERT/UPDATE is REVOKED on `contacts`/`activities`/`events`; every
  SECURITY DEFINER RPC that takes a `target_workspace_id` checks
  `is_workspace_member()` as its FIRST statement. Adversarially tested: see
  `test/governance-sweep.test.mjs`'s 29-call sweep, one non-member-workspace
  call per definer RPC, all rejected.
- **Auth:** synthetic `username@throughline.invalid` over native Supabase
  Auth (no real email ever collected), `invalid-credentials` uniform for
  wrong-username-or-password (F9), recovery PIN 13 chars / 31-symbol
  unambiguous alphabet / ~64.4 bits (Ruling A), Argon2id via pgsodium,
  constant-time-shaped verify with a REAL `crypto_pwhash_str`-format dummy
  hash (SHOULD-FIX 3).
- **Rate limiting (H8, SF12):** capped backoff per presented username
  (resolution-blind, SF6) PLUS a broader per-IP throttle for the self-serve
  reset path, never a permanent lock; a flat non-decaying cap for the
  admin-reset path (deliberately NOT H8-shaped, see the SQL comment for why).
- **Lossless resets (F2, Niko's hard priority):** both reset paths only ever
  change the password; the one server-side encryption key is untouched
  either way, so every field is fully readable on the next login regardless
  of which credential authorized the reset. No key to strand, wrap, or lose.
- **Attachments (F12, SF9):** mime allowlist + 10MB cap enforced at the
  bucket level AND re-checked in `record_event_attachment`; magic-byte
  sniffing in the Edge Function (never trusts the declared Content-Type);
  server-minted UUID filenames; the 10-per-event count is a UX guardrail
  (Ruling B), not the real abuse control (a per-workspace storage budget +
  project alarm, not designed this round, open-questions.md item 17).
- **Idempotency (F6):** `processed_mutations`, checked by
  `merge_duplicate_contact`, `make_attendee_a_partner`, and
  `record_event_attachment`/`import_store_file`; replay returns the same
  result, never re-applies.
- **LWW sync (F5, SHOULD-FIX 3):** `expected_last_modified` on
  `save_contact`/`save_activity`/`save_event`, returning `{ applied,
  current_last_modified }` so a stale write is DETECTABLE, not silently
  clobbered or silently ignored.
- **PII logging discipline (F8):** `pii_soft_scan`/`audit_pii_softflag`
  ported byte-for-byte from `backend/src/lib/piiGuard.js`, metric-only
  (field names logged, never the text). `audit_pii_softflag` is itself
  EXECUTE-revoked from every client role after the 0006 fix.

## H12 SECURITY DEFINER governance sweep (the permanent checklist line)

Every SECURITY DEFINER function enumerated. Functions taking a
`target_workspace_id` must have `is_workspace_member()` as the first
effective statement (verified adversarially, `test/governance-sweep.test.mjs`,
29 calls); functions with no workspace argument must be EXECUTE-revoked to
service_role/self-scoped, or trigger-only.

| Function | Guard | Verdict |
|---|---|---|
| `is_workspace_member` | n/a, it IS the check | OK |
| `get_pii_key`/`encrypt_pii`/`decrypt_pii` | EXECUTE revoked from anon/authenticated; service_role granted decrypt_pii only (0005, the feed) | OK |
| `handle_new_user`, `set_updated_at`, `guard_contact_protected`, `guard_migration_results_protected`, `log_audit`, `trg_activity_write_reproject`, `trg_activity_contacts_reproject` | trigger context only | OK |
| `write_snapshot`, `read_snapshot` | `is_workspace_member` first | OK |
| `generate_recovery_pin` | no workspace arg; self-scoped to `auth.uid()` | OK |
| `verify_recovery_pin` | EXECUTE revoked, service_role only | OK |
| `recompute_promise_projection` | `is_workspace_member` first | OK |
| `save_contact`/`list_contacts`/`get_contact`/`archive_contact`/`restore_contact` | `is_workspace_member` first | OK |
| `delete_contact_cascade` | `is_workspace_member` first; flipped INVOKER->DEFINER this round (0002), see file comment | OK |
| `save_activity`/`list_activities`/`get_activity`/`archive_activity`/`restore_activity`/`delete_activity`/`update_activity_note`/`update_activity_promise` | `is_workspace_member` first | OK |
| `audit_pii_softflag` | EXECUTE revoked (0006 fix, was missing) | OK (fixed this round) |
| `save_event`/`list_events`/`get_event`/`delete_event` | `is_workspace_member` first | OK |
| `make_attendee_a_partner`/`merge_duplicate_contact` | `is_workspace_member` first | OK |
| `get_or_create_feed_token`/`rotate_feed_token` | `is_workspace_member` first; self-scoped write | OK |
| `record_event_attachment`/`delete_event_attachment` | `is_workspace_member` first | OK |
| `export_workspace`/`wipe_workspace`/`import_store_file` | `is_workspace_member` first | OK |
| `record_admin_reset`, `check_admin_reset_rate_limit` | EXECUTE revoked, service_role only | OK |
| `check_reset_rate_limit`, `record_password_reset_attempt`, `record_pin_reset` | EXECUTE revoked, service_role only | OK |
| `get_recent_security_notice`/`acknowledge_security_notice` | no workspace arg; self-scoped to `auth.uid()` | OK |

## Verification posture (the honest line)

**Local-Postgres-verified (pglite, `backend/supabase/test/`, 45/45 passing):**
every SQL function's logic, including the encryption round-trip, RLS
cross-tenant behavior, the full H12 adversarial sweep, LWW conflict
detection, idempotency replay, the merge field-wins direction, the rate
limiters' actual threshold math, and NEW-1's exact failure mode reproduced
then proven fixed. Four Supabase-managed pieces are STUBBED for this (auth,
vault, pgsodium, storage); each stub's honesty scope is documented in
`test/harness.mjs`'s header. The pgsodium stub in particular tests CONTROL
FLOW only (that `verify_recovery_pin` always does the same amount of work on
every path), not real Argon2id.

**Statically reviewed, not executed (`tsc --noEmit`, zero errors):** the four
Edge Functions. No Deno runtime is available in this build environment.

**Reasoned, not executed at all (named plainly, matching Frederick's
checklist item 15 and the open-questions.md consolidated list, unchanged and
carried forward):**
1. Vault/pgcrypto grants for the migration-running role against a REAL
   Supabase project (`get_pii_key()`'s `vault.decrypted_secrets` access).
2. pgsodium's real acceptance of the shipped `dummy_hash` PHC string and
   real Argon2id timing equivalence (SHOULD-FIX 3's live half).
3. Realtime authorization (the publication add is done; RLS-aware
   `postgres_changes` actually being enforced needs a live project, SF4).
4. Auth project config: leaked-password/HIBP protection, minimum password
   length, "Confirm email" OFF, no SMTP configured (SF7, all dashboard/CLI
   settings, no SQL representation).
5. The Edge Functions' actual network behavior, CORS, and the Admin API
   call shapes (`admin-reset/index.ts`'s `resolveUserIdByEmail` is
   explicitly sketched, not pinned, because supabase-js's admin user-lookup
   shape needs a live project to confirm).
6. Storage's real upload/signed-URL behavior (pglite has no Storage API to
   exercise).

## Honest deferred list (not done, said plainly)

- `import_store_file` does NOT reproduce the full v2.1 `merge.js`
  added/updated/conflicts/needsFix classification, only aggregate counts.
  The SAFETY property (snapshot-first, all-or-nothing, lossless ids,
  idempotent) is real and tested; the UI-facing `MergeResult` detail is not
  ported this round. Named in the file header, `0003_events_attachments_wholestore.sql`.
- `make_attendee_a_partner`'s freehand `attendee_names_enc` splice is a
  naive comma-join edit (misfires on a name containing ", "), unchanged from
  the round-4 draft, not resolved this round either.
- The per-workspace storage budget + project storage alert (Ruling B's REAL
  attachment abuse control) is not designed this round (open-questions.md
  item 17), only the UX-guardrail caps.
- `admin-reset`'s username-to-user-id lookup is sketched, not pinned to a
  specific supabase-js Admin API call shape (needs a live project).
- Nothing in the "reasoned, not executed" list above has a SQL or TS
  artifact standing in for it; each is named with a reason and, where one
  exists, an owner (open-questions.md).
