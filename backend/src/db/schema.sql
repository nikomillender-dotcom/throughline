-- Throughline backend schema (schemaVersion 3). Enum columns are CHECK-
-- constrained at the database level (backend-spec-v2.md section 3) in
-- addition to the application-level validation in src/lib/validators.js
-- (belt and suspenders, per INV-7). Every workspace-scoped table's primary
-- key is COMPOSITE (workspace_id, id) so a client-supplied id can only ever
-- address a row inside its own workspace (Fix A1); this is the load-bearing
-- authorization guard, enforced structurally, not just in application code.
--
-- v2 note: this file is the FRESH-INSTALL shape. An already-existing v1
-- database file (old columns, no join table) is brought up to this shape by
-- src/db/schemaMigrationV2.js, which runs ALTER TABLE ADD COLUMN /
-- backfill statements at connection open, guarded by column-existence
-- checks so it is a no-op against a database already on this shape. See that
-- file for the full upgrade story; this file never DROPs a legacy column,
-- so an operator always has the raw pre-upgrade data to fall back to.
--
-- v2.1 note (backend-spec-v2.1.md section 2.5, B2): the same story repeats
-- for activities.promise_enc/promise_due_date/promise_status, brought up on
-- an already-deployed v2 database by src/db/schemaMigrationV3.js. The
-- cross-column INV-9 CHECK on the activities table below (promise_status
-- consistent with promise_enc) is a FRESH-INSTALL-ONLY guarantee: SQLite's
-- ALTER TABLE ADD COLUMN cannot add a table-level, multi-column CHECK
-- constraint without a full table rebuild, and this codebase's stated policy
-- (see schemaMigrationV2.js) is to never do a destructive-shaped ALTER. So
-- an already-deployed v2 database gets the columns via ALTER (with a
-- column-level enum CHECK on promise_status alone) but relies on
-- application-level enforcement (src/lib/validators.js enforceInv9, applied
-- on every write path) for the cross-column INV-9 guarantee. The test suite
-- runs against this fresh-install shape, so the CHECK is exercised there.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  assignee TEXT NOT NULL CHECK (assignee IN ('niko','lokeya')),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- v2: currentUser (Assignee) -> userName (free text, 1..8 code points).
-- schema_version tracks per-workspace content-migration state (distinct from
-- the raw SQL column shape, which schemaMigrationV2.js keeps current
-- regardless): 1 means this workspace's rows still need the CONTENT-level
-- migrate1to2 pass (the "Event: " notes backfill) applied once, lazily, at
-- its next GET /api/bootstrap (services/workspaceMigration.js).
CREATE TABLE IF NOT EXISTS settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
  schema_version INTEGER NOT NULL DEFAULT 3,
  user_name TEXT NOT NULL DEFAULT 'Niko',
  last_backup_at TEXT,
  last_sync_at TEXT,
  cadence_new INTEGER NOT NULL,
  cadence_warming INTEGER NOT NULL,
  cadence_established INTEGER NOT NULL,
  cadence_dormant INTEGER NOT NULL,
  alarm_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  onboarded_at TEXT,
  review_day TEXT NOT NULL CHECK (review_day IN ('MO','TU','WE','TH','FR','SA','SU'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  org TEXT NOT NULL,
  contact_name_enc BLOB,
  job_title TEXT NOT NULL DEFAULT '',
  email_enc BLOB,
  phone_enc BLOB,
  prong TEXT NOT NULL CHECK (prong IN ('community','school','employer')),
  stage TEXT NOT NULL CHECK (stage IN ('new','warming','established','dormant')),
  event_tag TEXT NOT NULL DEFAULT '',
  last_contact_date TEXT,
  promise_enc BLOB,
  promise_due_date TEXT,
  next_follow_up_date TEXT,
  next_action_text TEXT NOT NULL DEFAULT '',
  assignee TEXT NOT NULL CHECK (assignee IN ('niko','lokeya')),
  notes_enc BLOB,
  status TEXT NOT NULL CHECK (status IN ('active','archived')),
  archived_reason TEXT NOT NULL DEFAULT '',
  archived_at TEXT,
  sequence_id TEXT,
  sequence_step INTEGER,
  cadence_override_days INTEGER,
  ics_sequence INTEGER NOT NULL DEFAULT 0,
  calendar_dirty INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_modified TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = 'active' AND next_follow_up_date IS NOT NULL AND next_follow_up_date <> '')
      OR (status = 'archived' AND archived_reason <> ''))
);

CREATE INDEX IF NOT EXISTS idx_contacts_ws_status ON contacts(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_contacts_ws_due ON contacts(workspace_id, next_follow_up_date);
CREATE INDEX IF NOT EXISTS idx_contacts_ws_event ON contacts(workspace_id, event_tag);

-- v2: contact_id (scalar) -> the activity_contacts join table below
-- (activity.contactIds[]). A join table, not a JSON array column, per
-- backend-spec-v2.md section 3's stated preference: it makes "attached to
-- this contact" and the delete-cascade clean SQL instead of JSON scanning.
CREATE TABLE IF NOT EXISTS activities (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  prong TEXT NOT NULL CHECK (prong IN ('community','school','employer')),
  event_tag TEXT NOT NULL DEFAULT '',
  deliverable_code TEXT,
  pre_ets INTEGER NOT NULL CHECK (pre_ets IN (0,1)),
  status TEXT NOT NULL CHECK (status IN ('completed','groundwork')),
  partner_types TEXT NOT NULL DEFAULT '[]',
  report_paragraph TEXT NOT NULL DEFAULT '',
  paste_target TEXT NOT NULL DEFAULT '',
  quarter_key TEXT NOT NULL,
  assignee TEXT NOT NULL CHECK (assignee IN ('niko','lokeya')),
  source TEXT NOT NULL CHECK (source IN ('triage','quick-capture','manual','sequence')),
  notes_enc BLOB,
  -- v2.1 (backend-spec-v2.1.md section 2.5, B2 BLOCKER): promise is freehand
  -- PII of the exact same class as notes, so it is field-encrypted at rest
  -- EXACTLY like notes_enc, never a plaintext `promise TEXT` column.
  -- promise_due_date/promise_status are a date and a closed enum, not PII,
  -- stored plaintext (matching contacts.promise_due_date).
  promise_enc BLOB,
  promise_due_date TEXT,
  promise_status TEXT NOT NULL DEFAULT 'none' CHECK (promise_status IN ('none','open','kept','cleared')),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  last_modified TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id),
  -- INV-9: promiseStatus != 'none' IFF promise is non-empty. promise_enc is
  -- NULL exactly when the plaintext was "" (encryptField's stated contract),
  -- so "promise_enc IS NULL" is the DB-level stand-in for "promise === ''"
  -- without ever decrypting inside a CHECK. Fresh-install only (see header).
  CHECK ((promise_status = 'none' AND promise_enc IS NULL)
      OR (promise_status != 'none' AND promise_enc IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_activities_ws_quarter ON activities(workspace_id, quarter_key);
CREATE INDEX IF NOT EXISTS idx_activities_ws_archived ON activities(workspace_id, archived_at);

-- No FK constraint to contacts(id) here deliberately (matches v1's stance on
-- contact_id, which never had one either): referential integrity for
-- contactIds (INV-8) is enforced in application code at write time
-- (reject a direct write referencing a non-existent contact) and by a
-- silent scrub pass on import (dangling ids from a partial export are not a
-- user-facing fix, per backend-spec-v2.md section 6).
CREATE TABLE IF NOT EXISTS activity_contacts (
  workspace_id TEXT NOT NULL,
  activity_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, activity_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_activity_contacts_contact ON activity_contacts(workspace_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_activity_contacts_activity ON activity_contacts(workspace_id, activity_id);

CREATE TABLE IF NOT EXISTS feed_tokens (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  rotated_at TEXT NOT NULL,
  revoked_at TEXT
);

-- Fix A4: tracks the max SEQUENCE ever published per follow-up UID so the
-- webcal feed can never emit a lower one, even after a merge overwrites a
-- record with an incoming, lower icsSequence.
CREATE TABLE IF NOT EXISTS feed_sequence_counters (
  workspace_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  max_sequence INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, uid)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT,
  user_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  at TEXT NOT NULL,
  meta_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_ws_at ON audit_log(workspace_id, at);

-- Staged first-login migration input (section 6). Populated by the
-- operator-run scripts/stage-migration.js, consumed by the next
-- GET /api/bootstrap call for that workspace via the shared merge path.
CREATE TABLE IF NOT EXISTS pending_imports (
  workspace_id TEXT PRIMARY KEY,
  file_json TEXT NOT NULL,
  staged_at TEXT NOT NULL,
  consumed_at TEXT
);

CREATE TABLE IF NOT EXISTS digest_log (
  user_id TEXT NOT NULL,
  sent_date TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_id, sent_date)
);

-- Pre-import / pre-migration snapshots, encrypted at rest (section 6, 8.3).
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pre-import','pre-migration')),
  file_name TEXT NOT NULL,
  encrypted_blob BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_ws ON snapshots(workspace_id, created_at);

-- v2 NEW (backend-spec-v2.md section 7.1): the last first-login migration's
-- full MergeResult for a workspace, so GET /api/migration/last-result can
-- return it once and "migrated: false" after acknowledge. Separate from
-- audit_log on purpose: audit_log is an append-only accountability trail
-- (never mutated), this is application read-state (mutated on acknowledge).
CREATE TABLE IF NOT EXISTS migration_results (
  workspace_id TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  ran_at TEXT NOT NULL,
  acknowledged_at TEXT
);

-- v2 NEW (backend-spec-v2.md section 7.2): tracks the most recent import (or
-- first-login migration)'s snapshot so POST /api/import/undo can restore it
-- exactly once. One row per workspace; undone_at gates the 409 "nothing to
-- undo" response on a second call.
CREATE TABLE IF NOT EXISTS last_import_snapshot (
  workspace_id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  undone_at TEXT
);
