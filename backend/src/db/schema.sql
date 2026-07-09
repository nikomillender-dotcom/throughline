-- Throughline backend schema (schemaVersion 1). Enum columns are CHECK-
-- constrained at the database level (backend-spec.md section 3) in addition
-- to the application-level validation in src/lib/validators.js (belt and
-- suspenders, per INV-7). Every workspace-scoped table's primary key is
-- COMPOSITE (workspace_id, id) so a client-supplied id can only ever
-- address a row inside its own workspace (Fix A1); this is the load-bearing
-- authorization guard, enforced structurally, not just in application code.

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

CREATE TABLE IF NOT EXISTS settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
  schema_version INTEGER NOT NULL DEFAULT 1,
  current_user TEXT NOT NULL CHECK (current_user IN ('niko','lokeya')),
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
  email_enc BLOB,
  phone_enc BLOB,
  prong TEXT NOT NULL CHECK (prong IN ('community','school','employer')),
  stage TEXT NOT NULL CHECK (stage IN ('new','warming','established','dormant')),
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

CREATE TABLE IF NOT EXISTS activities (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  contact_id TEXT,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  prong TEXT NOT NULL CHECK (prong IN ('community','school','employer')),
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
  created_at TEXT NOT NULL,
  last_modified TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);

CREATE INDEX IF NOT EXISTS idx_activities_ws_quarter ON activities(workspace_id, quarter_key);
CREATE INDEX IF NOT EXISTS idx_activities_ws_contact ON activities(workspace_id, contact_id);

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
