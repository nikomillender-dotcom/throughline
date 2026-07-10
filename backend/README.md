# Throughline backend

Persistence, sync, and notifications for Throughline. Built by Hubert
(Back-End Specialist, Coding Wing) from `backend-spec.md` (v1) and
`backend-spec-v2.md` (the delta) on the project blackboard. Standalone
service: every endpoint round-trips against the exact contract types in
section 5 of the spec (schemaVersion 2), tested with curl and fixtures, no
front end required.

## Run it

```
cd backend
npm install
npm run seed              # creates the one shared workspace + niko/lokeya seats
npm start                 # http://localhost:4790 (or https, see below)
```

`npm run seed` prints dev login credentials to the console. Those are local
demo credentials only.

### TLS (do this for a real security demo, optional for quick iteration)

```
bash scripts/generate-dev-cert.sh
npm start
```

If `data/dev-cert/{key,cert}.pem` exist, `server.js` starts over real HTTPS
with a self-signed cert (use `curl -k` or `-sk`). Otherwise it falls back to
plain HTTP with a loud console warning. Production must always terminate
real TLS (backend-spec.md section 8.2); the fallback exists so a fresh clone
is curlable immediately.

## Test it

```
npm test
```

76 tests (`node --test`, zero test-framework dependency): enum/invariant
validators, the shared merge algorithm (added/updated/conflicts/needsFix,
first-ever-merge conflicts, Fix A2 orientation, idempotency, v2 INV-8
dangling-contactIds scrub), the full HTTP surface (auth, contacts, activities,
settings, export/import/wipe, workspace-scoping/Fix A1, and the v2 new
endpoints below), the webcal feed (token rotation, PII-minimization, Fix A4
monotonic SEQUENCE), the Monday digest scheduler, a parity check that the
backend's closed-enum lists have not drifted from the front end's, the pure
`migrate1to2` function (the conservative capped "Event: " backfill,
`contactId -> contactIds[]`, idempotency), and a from-scratch legacy v1
database upgrade test (`test/schemaMigrationV2.test.js`) that hand-builds the
OLD table shape and proves the ALTER-based shim brings it up losslessly.

## The seam, for Edelgard

The `HttpDataStore` adapter you wire at the composition root calls the
endpoints below; every one of them round-trips the exact contract types from
`backend-spec.md` section 5 (same as `integration-overview.md` section 3.1,
byte-identical, verified).

| DataStore method | HTTP |
|---|---|
| `init()` | `GET /api/bootstrap` |
| `listContacts(filter?)` | `GET /api/contacts?status=&prong=&assignee=&stage=&eventTag=&dueOnOrBefore=&search=` |
| `getContact(id)` | `GET /api/contacts/:id` (404 on miss) |
| `saveContact(input)` | `PUT /api/contacts/:id` |
| `archiveContact(id, reason)` | `POST /api/contacts/:id/archive` |
| `restoreContact(id, date)` | `POST /api/contacts/:id/restore` |
| `deleteContact(id, opts?)` **v2** | `DELETE /api/contacts/:id?activities=detach\|delete` (detach-not-destroy cascade, one transaction) |
| `listActivities(filter?)` | `GET /api/activities?quarterKey=&prong=&preEts=&contactId=&archived=` (`contactId` means "attached to"; `archived` omitted = non-archived only) |
| `saveActivity(input)` | `PUT /api/activities/:id` |
| `archiveActivity(id)` **v2** | `POST /api/activities/:id/archive` |
| `restoreActivity(id)` **v2** | `POST /api/activities/:id/restore` |
| `deleteActivity(id)` **v2** | `DELETE /api/activities/:id` |
| `updateActivityNote(id, notes)` **v2** | `PATCH /api/activities/:id/note` (edits notes in place, never creates; PII soft-scan is metric-only, see below) |
| `getSettings()` | `GET /api/settings` |
| `saveSettings(patch)` | `PATCH /api/settings` (v2: `userName` 1..8 Unicode code points, enforced server-side) |
| `exportAll()` | `GET /api/export` |
| `importAll(file)` | `POST /api/import` |
| `wipeAll()` | `POST /api/wipe` |
| `subscribe(listener)` | `GET /api/stream` (SSE, bare `{ type }` events, self-echoes are the adapter's job to ignore per Fix A3) |

Auth and feed (not part of the DataStore contract, but required by it):

| Purpose | HTTP |
|---|---|
| Login | `POST /api/auth/login` `{ email, password }` |
| Logout | `POST /api/auth/logout` |
| Current user | `GET /api/auth/me` |
| Webcal feed | `GET /feed/:token.ics` (no session auth, the token is the credential) |
| Rotate feed token | `POST /api/feed/rotate` |

Two additive, out-of-contract endpoints (adjudicated in `backend-spec-v2.md`
section 7, see the header comments in `src/routes/migration.js` and
`src/routes/exportImport.js`):
- `GET /api/migration/last-result` -> `{ migrated, ranAt, result }`, exposing
  the most recent first-login migration's full `MergeResult` exactly once
  (`?acknowledge=1` or `POST /api/migration/acknowledge` marks it seen).
- `POST /api/import/undo` -> `{ ok: true }`, an atomic, single-level, server-
  side restore of the pre-import (or pre-migration) snapshot; 409s with
  "Nothing to undo." when there is nothing pending.

## File map

```
src/server.js                entry point: TLS-or-http, scheduler start
src/app.js                   router wiring, CORS, security headers, error handling
src/router.js                minimal path router, zero dependency
src/httpUtil.js               cookies, JSON body/response, HttpError
src/config.js                 env loading, fails loud on missing security config

src/lib/                      pure logic, PARITY COPIES of the frontend's src/store/*
  validators.js                closed enums + INV-1/2/4/5/7/8 (test/parity.test.js guards enum drift)
  migrate.js         **v2**    migrate1to2: the conservative capped "Event: " backfill, contactId -> contactIds[], truncate8/userName seed
  dateUtil.js, quarterUtil.js, uuid.js, piiGuard.js
  icsFeed.js                   VTIMEZONE/.ics building for the webcal feed (Fix A4 monotonic SEQUENCE)
  crypto.js                    AES-256-GCM field-level encryption (section 8.3), now also covering the new PII-bearing fields

src/db/                       one repository module per table; the ONLY code that touches SQL
  schema.sql                   DDL (schemaVersion 2 shape), CHECK constraints, composite (workspace_id, id) PKs (Fix A1)
  schemaMigrationV2.js **v2**  ALTER-TABLE shim: upgrades a genuine pre-existing v1 .sqlite file's COLUMN shape in place, idempotent, never drops a legacy column
  connection.js                node:sqlite, zero external DB server to provision; runs the shim above at every connection open
  contactsRepo.js, activitiesRepo.js (v2: contactIds via the activity_contacts join table, event_tag, archived_at), settingsRepo.js (v2: userName), usersRepo.js,
  sessionsRepo.js, auditRepo.js, snapshotsRepo.js, feedRepo.js,
  pendingImportsRepo.js, digestRepo.js,
  migrationResultsRepo.js **v2**, lastImportSnapshotRepo.js **v2**

src/auth/
  passwords.js                 argon2id hashing (the one runtime npm dependency)
  middleware.js                 session resolution; workspaceId comes from HERE ONLY (Fix A1)

src/services/
  merge.js                     THE shared merge algorithm (import AND migration, one code path); v2: schemaVersion 2, migrate1to2 wiring, INV-8 scrub pass
  workspaceMigration.js **v2** the schemaVersion 1 -> 2 CONTENT upgrade for a workspace's own already-stored rows (not from a JSON import), lazy, once, snapshotted first
  changeBus.js                  in-process SSE pub/sub, per workspace
  feedSequence.js                Fix A4: monotonic-per-UID SEQUENCE tracking
  digest.js                      Monday triage digest content + scheduler

src/routes/                   one module per endpoint group, all workspace-scoped via requireAuth; v2 adds delete/archive/restore/note routes to contacts.js and activities.js, the acknowledge route to migration.js, and import/undo to exportImport.js

fixtures/sample-export.json               a schemaVersion 1 StoreFile fixture for exercising the migration path
fixtures/sample-export-v1-migration.json  **v2** exercises BOTH the "Event: " promote path and the never-wipe freehand path in one file, plus a legacy contactId -> contactIds[] activity
scripts/
  seed.js                       seeds the one shared workspace + niko/lokeya
  stage-migration.js             stages a first-login migration file for a user's workspace
  generate-key.js                mints THROUGHLINE_DATA_KEY
  generate-dev-cert.sh            local self-signed TLS cert for a real HTTPS demo
  restore-snapshot.js             operator-run rollback from any encrypted snapshot (pre-import or pre-migration)

test/                         node:test, zero framework dependency, 76 tests
```

## Security posture (backend-spec.md section 8), what is actually implemented

- **Transport:** TLS via `data/dev-cert/` locally (HSTS always sent); production must terminate real TLS.
- **At rest:** AES-256-GCM field-level encryption on `contactName`, `email`, `phone`, `promise`, `notes` (Contact) and `notes` (Activity); `jobTitle` and `eventTag` are short, structured, non-freehand fields (a role/title and a promoted event name, not narrative text) and are stored in plaintext columns, consistent with the spec's freehand-field-only encryption scope. Pre-import/pre-migration snapshots and exports are encrypted blobs, access-controlled behind the same auth path as everything else. Whole-database-file encryption (an encrypted disk volume) is an infra/deploy concern, flagged, not implemented in app code.
- **PII soft-scan is metric-only (v2, Frederick finding 5):** `updateActivityNote` and every other freehand write run the same heuristic scan as v1, but the audit entry records ONLY the flagged field name (e.g. `{"fields":["notes"]}`), never the note text or the matched substring. Verified in `test/v2Http.test.js` by sweeping every audit row for the workspace and asserting the raw note text never appears anywhere in `meta_json`.
- **Auth:** argon2id password hashing; session tokens are 256-bit CSPRNG values, stored only as a SHA-256 hash, delivered in httpOnly + Secure + SameSite=Lax cookies.
- **Authorization (Fix A1):** every read and upsert resolves `WHERE workspace_id = session.workspaceId AND id = :id`; the composite primary key on `contacts`/`activities` makes this structural, not just a `WHERE` clause a future refactor could drop. Verified in `test/http.test.js` ("Fix A1" test): a session in workspace B cannot read, and cannot overwrite, a record in workspace A even when it supplies the exact same id.
- **Server-side validation:** every write (`PUT`, `POST /import`, `PATCH /settings`) re-validates schema, closed enums (INV-7), and INV-1/INV-2/INV-4/INV-5 server-side; rejected writes never partially apply.
- **Webcal feed (section 8.1):** 256-bit token, stored hashed, rotatable and revocable, PII-minimized body (org, contact name, derived action text only, verified in `test/feed.test.js`), never logged in cleartext (`src/app.js`'s request logger redacts the `/feed/` path specifically).
- **CORS:** locked to a single allowlisted origin (`THROUGHLINE_ALLOWED_ORIGIN`), credentials mode.
- **Audit log:** every write, archive/restore, settings patch, export, import, migration, feed rotation, and wipe is logged with who and when. Deliberately NOT purged by `wipeAll` (a wipe should not also erase the record that it happened).
- **Real delete (section 8.8):** `wipeAll` deletes contacts, activities, snapshots, and pending-import staging rows for the workspace; verified in `test/http.test.js` (re-importing a post-wipe export comes back as `added`, proof nothing survived).

## Migrating v1 to v2 (three layers, three rollback stories)

1. **SQL column shape** (`src/db/schemaMigrationV2.js`): ALTER TABLE ADD COLUMN
   with blank/null defaults, guarded by a column-existence check, run at
   every connection open. Never drops a legacy column (`contact_id` on
   activities, `current_user` on settings survive, unused), so the raw
   pre-upgrade data is always still there if anything looks wrong.
2. **JSON-ingest content migration** (`src/lib/migrate.js` `migrate1to2`,
   wired into `services/merge.js`): runs on an imported or staged
   schemaVersion 1 `StoreFile`. Rollback story: `POST /api/import` and the
   bootstrap-triggered first-login migration both write a pre-merge snapshot
   before touching anything; `POST /api/import/undo` restores it atomically,
   and the operator-run `scripts/restore-snapshot.js` can restore any
   snapshot by id as a manual fallback.
3. **Live-workspace content migration** (`src/services/workspaceMigration.js`):
   for a workspace whose contacts/activities were written directly through
   the v1 API (never through a JSON import) and so may still carry the
   "Event: " notes hack. Gated on `settings.schemaVersion < 2`, so it runs
   at most once per workspace, lazily, at that workspace's next
   `GET /api/bootstrap`. Rollback story: same as above, it writes its own
   pre-migration snapshot (kind `pre-migration`) before persisting anything,
   restorable the same way.

All three layers share the exact same conservative, capped "Event: " backfill
rule (Frederick finding 1): promote to `eventTag` ONLY when `notes` is a
single line starting with `"Event: "` with a remainder of 80 characters or
fewer; otherwise `notes` is left completely untouched. See
`test/migrate.test.js` for the full battery of edge cases (multi-line,
over-length, exactly-80, freehand-that-happens-to-start-the-same-way) and
`test/schemaMigrationV2.test.js` for a from-scratch legacy v1 database proof.

## Known deviations and open items (flagged, not hidden)

See the final report to the Manager for the full list with rationale. In
short: storage engine is SQLite instead of Postgres (spec explicitly
delegates this choice); local argon2id credential auth instead of a live
Google OAuth integration (no real IdP credentials exist in this build
environment; architected so a real IdP is a contained swap); the Monday
digest ships with a console/log transport, not a live email/push provider
(spec is silent on which provider, no credentials available); whole-disk
database encryption is an infra responsibility, not app code; the Texas
breach-notification confirmation from Miriel (Tex. Bus. and Com. Code 521)
is still an open item per the spec, not something Hubert can close himself.
