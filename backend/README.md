# Throughline backend

Persistence, sync, and notifications for Throughline. Built by Hubert
(Back-End Specialist, Coding Wing) from `backend-spec.md` on the project
blackboard. Standalone service: every endpoint round-trips against the exact
contract types in section 5 of the spec, tested with curl and fixtures, no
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

42 tests (`node --test`, zero test-framework dependency): enum/invariant
validators, the shared merge algorithm (added/updated/conflicts/needsFix,
first-ever-merge conflicts, Fix A2 orientation, idempotency), the full HTTP
surface (auth, contacts, activities, settings, export/import/wipe,
workspace-scoping/Fix A1), the webcal feed (token rotation, PII-minimization,
Fix A4 monotonic SEQUENCE), the Monday digest scheduler, and a parity check
that the backend's closed-enum lists have not drifted from the front end's.

## The seam, for Edelgard

The `HttpDataStore` adapter you wire at the composition root calls the
endpoints below; every one of them round-trips the exact contract types from
`backend-spec.md` section 5 (same as `integration-overview.md` section 3.1,
byte-identical, verified).

| DataStore method | HTTP |
|---|---|
| `init()` | `GET /api/bootstrap` |
| `listContacts(filter?)` | `GET /api/contacts?status=&prong=&assignee=&stage=&dueOnOrBefore=&search=` |
| `getContact(id)` | `GET /api/contacts/:id` (404 on miss) |
| `saveContact(input)` | `PUT /api/contacts/:id` |
| `archiveContact(id, reason)` | `POST /api/contacts/:id/archive` |
| `restoreContact(id, date)` | `POST /api/contacts/:id/restore` |
| `listActivities(filter?)` | `GET /api/activities?quarterKey=&prong=&preEts=&contactId=` |
| `saveActivity(input)` | `PUT /api/activities/:id` |
| `getSettings()` | `GET /api/settings` |
| `saveSettings(patch)` | `PATCH /api/settings` |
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

One additive, out-of-contract endpoint, flagged (see the header comment in
`src/routes/migration.js`): `GET /api/migration/last-result` exposes the most
recent first-login migration's full `MergeResult`, because `backend-spec.md`
defines `GET /api/bootstrap`'s return type as `StoreFile` only and does not
state how a migration's `conflicts`/`needsFix` reach a human reviewer.

## File map

```
src/server.js                entry point: TLS-or-http, scheduler start
src/app.js                   router wiring, CORS, security headers, error handling
src/router.js                minimal path router, zero dependency
src/httpUtil.js               cookies, JSON body/response, HttpError
src/config.js                 env loading, fails loud on missing security config

src/lib/                      pure logic, PARITY COPIES of the frontend's src/store/*
  validators.js                closed enums + INV-1/2/4/5/7 (test/parity.test.js guards drift)
  dateUtil.js, quarterUtil.js, uuid.js, piiGuard.js
  icsFeed.js                   VTIMEZONE/.ics building for the webcal feed (Fix A4 monotonic SEQUENCE)
  crypto.js                    AES-256-GCM field-level encryption (section 8.3)

src/db/                       one repository module per table; the ONLY code that touches SQL
  schema.sql                   DDL, CHECK constraints for every enum, composite (workspace_id, id) PKs (Fix A1)
  connection.js                node:sqlite, zero external DB server to provision
  contactsRepo.js, activitiesRepo.js, settingsRepo.js, usersRepo.js,
  sessionsRepo.js, auditRepo.js, snapshotsRepo.js, feedRepo.js,
  pendingImportsRepo.js, digestRepo.js

src/auth/
  passwords.js                 argon2id hashing (the one runtime npm dependency)
  middleware.js                 session resolution; workspaceId comes from HERE ONLY (Fix A1)

src/services/
  merge.js                     THE shared merge algorithm (import AND migration, one code path)
  changeBus.js                  in-process SSE pub/sub, per workspace
  feedSequence.js                Fix A4: monotonic-per-UID SEQUENCE tracking
  digest.js                      Monday triage digest content + scheduler

src/routes/                   one module per endpoint group, all workspace-scoped via requireAuth

fixtures/sample-export.json   a StoreFile fixture for exercising the migration path
scripts/
  seed.js                       seeds the one shared workspace + niko/lokeya
  stage-migration.js             stages a first-login migration file for a user's workspace
  generate-key.js                mints THROUGHLINE_DATA_KEY
  generate-dev-cert.sh            local self-signed TLS cert for a real HTTPS demo

test/                         node:test, zero framework dependency, 42 tests
```

## Security posture (backend-spec.md section 8), what is actually implemented

- **Transport:** TLS via `data/dev-cert/` locally (HSTS always sent); production must terminate real TLS.
- **At rest:** AES-256-GCM field-level encryption on `contactName`, `email`, `phone`, `promise`, `notes` (Contact) and `notes` (Activity); pre-import/pre-migration snapshots and exports are encrypted blobs, access-controlled behind the same auth path as everything else. Whole-database-file encryption (an encrypted disk volume) is an infra/deploy concern, flagged, not implemented in app code.
- **Auth:** argon2id password hashing; session tokens are 256-bit CSPRNG values, stored only as a SHA-256 hash, delivered in httpOnly + Secure + SameSite=Lax cookies.
- **Authorization (Fix A1):** every read and upsert resolves `WHERE workspace_id = session.workspaceId AND id = :id`; the composite primary key on `contacts`/`activities` makes this structural, not just a `WHERE` clause a future refactor could drop. Verified in `test/http.test.js` ("Fix A1" test): a session in workspace B cannot read, and cannot overwrite, a record in workspace A even when it supplies the exact same id.
- **Server-side validation:** every write (`PUT`, `POST /import`, `PATCH /settings`) re-validates schema, closed enums (INV-7), and INV-1/INV-2/INV-4/INV-5 server-side; rejected writes never partially apply.
- **Webcal feed (section 8.1):** 256-bit token, stored hashed, rotatable and revocable, PII-minimized body (org, contact name, derived action text only, verified in `test/feed.test.js`), never logged in cleartext (`src/app.js`'s request logger redacts the `/feed/` path specifically).
- **CORS:** locked to a single allowlisted origin (`THROUGHLINE_ALLOWED_ORIGIN`), credentials mode.
- **Audit log:** every write, archive/restore, settings patch, export, import, migration, feed rotation, and wipe is logged with who and when. Deliberately NOT purged by `wipeAll` (a wipe should not also erase the record that it happened).
- **Real delete (section 8.8):** `wipeAll` deletes contacts, activities, snapshots, and pending-import staging rows for the workspace; verified in `test/http.test.js` (re-importing a post-wipe export comes back as `added`, proof nothing survived).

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
