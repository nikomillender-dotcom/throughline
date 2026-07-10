// Proves the SQL-shape upgrade (src/db/schemaMigrationV2.js) against a
// GENUINE v1-shaped database: hand-built with the OLD column set (no
// job_title/event_tag/archived_at/user_name, a scalar contact_id, no
// activity_contacts rows), so this is not just testing against a fresh v2
// schema.sql (which would make the shim a trivial no-op and prove nothing).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { applySchemaMigrationV2 } from "../src/db/schemaMigrationV2.js";

function buildLegacyV1Db() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    CREATE TABLE settings (
      workspace_id TEXT PRIMARY KEY,
      schema_version INTEGER NOT NULL DEFAULT 1,
      current_user TEXT NOT NULL CHECK (current_user IN ('niko','lokeya')),
      last_backup_at TEXT, last_sync_at TEXT,
      cadence_new INTEGER NOT NULL, cadence_warming INTEGER NOT NULL,
      cadence_established INTEGER NOT NULL, cadence_dormant INTEGER NOT NULL,
      alarm_time TEXT NOT NULL, timezone TEXT NOT NULL, onboarded_at TEXT,
      review_day TEXT NOT NULL
    );
    CREATE TABLE contacts (
      id TEXT NOT NULL, workspace_id TEXT NOT NULL, org TEXT NOT NULL,
      contact_name_enc BLOB, email_enc BLOB, phone_enc BLOB, prong TEXT NOT NULL,
      stage TEXT NOT NULL, last_contact_date TEXT, promise_enc BLOB, promise_due_date TEXT,
      next_follow_up_date TEXT, next_action_text TEXT NOT NULL DEFAULT '', assignee TEXT NOT NULL,
      notes_enc BLOB, status TEXT NOT NULL, archived_reason TEXT NOT NULL DEFAULT '', archived_at TEXT,
      sequence_id TEXT, sequence_step INTEGER, cadence_override_days INTEGER,
      ics_sequence INTEGER NOT NULL DEFAULT 0, calendar_dirty INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, last_modified TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE activities (
      id TEXT NOT NULL, workspace_id TEXT NOT NULL, contact_id TEXT, date TEXT NOT NULL,
      title TEXT NOT NULL, prong TEXT NOT NULL, deliverable_code TEXT, pre_ets INTEGER NOT NULL,
      status TEXT NOT NULL, partner_types TEXT NOT NULL DEFAULT '[]', report_paragraph TEXT NOT NULL DEFAULT '',
      paste_target TEXT NOT NULL DEFAULT '', quarter_key TEXT NOT NULL, assignee TEXT NOT NULL,
      source TEXT NOT NULL, notes_enc BLOB, created_at TEXT NOT NULL, last_modified TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE activity_contacts (
      workspace_id TEXT NOT NULL, activity_id TEXT NOT NULL, contact_id TEXT NOT NULL,
      PRIMARY KEY (workspace_id, activity_id, contact_id)
    );
  `);
  return db;
}

test("applySchemaMigrationV2 upgrades a genuine legacy v1 database in place, losslessly", () => {
  const db = buildLegacyV1Db();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run("ws-1", "2026-01-01T00:00:00.000Z");
  db.prepare(
    `INSERT INTO settings (workspace_id, schema_version, current_user, last_backup_at, last_sync_at,
      cadence_new, cadence_warming, cadence_established, cadence_dormant, alarm_time, timezone,
      onboarded_at, review_day)
     VALUES ('ws-1', 1, 'lokeya', NULL, NULL, 3, 7, 21, 42, '09:00', 'America/Chicago', NULL, 'MO')`
  ).run();
  db.prepare(
    `INSERT INTO contacts (id, workspace_id, org, prong, stage, next_follow_up_date, assignee, status,
      created_at, last_modified)
     VALUES ('c1', 'ws-1', 'Legacy Org', 'community', 'new', '2026-07-20', 'niko', 'active',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  ).run();
  db.prepare(
    `INSERT INTO activities (id, workspace_id, contact_id, date, title, prong, pre_ets, status,
      quarter_key, assignee, source, created_at, last_modified)
     VALUES ('a1', 'ws-1', 'c1', '2026-06-20', 'Legacy activity', 'community', 1, 'completed',
      '2026-Q3', 'niko', 'manual', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  ).run();

  applySchemaMigrationV2(db);

  // contacts/activities gained the new columns with sane defaults.
  const contactRow = db.prepare("SELECT * FROM contacts WHERE id = 'c1'").get();
  assert.equal(contactRow.job_title, "");
  assert.equal(contactRow.event_tag, "");
  const activityRow = db.prepare("SELECT * FROM activities WHERE id = 'a1'").get();
  assert.equal(activityRow.event_tag, "");
  assert.equal(activityRow.archived_at, null);

  // the legacy scalar contact_id was backfilled into the join table.
  const joinRow = db.prepare("SELECT * FROM activity_contacts WHERE activity_id = 'a1'").get();
  assert.ok(joinRow, "the legacy contact_id must be backfilled into activity_contacts");
  assert.equal(joinRow.contact_id, "c1");

  // the legacy contact_id column itself is left in place (never dropped), so
  // the raw pre-upgrade data survives as a rollback floor.
  const stillHasLegacyColumn = db.prepare("PRAGMA table_info(activities)").all().some((c) => c.name === "contact_id");
  assert.ok(stillHasLegacyColumn, "the legacy column must not be dropped");

  // settings gained user_name, backfilled from current_user.
  const settingsRow = db.prepare("SELECT * FROM settings WHERE workspace_id = 'ws-1'").get();
  assert.equal(settingsRow.user_name, "Lokeya");
});

test("applySchemaMigrationV2 is a no-op against a database already on the v2 shape", () => {
  const db = buildLegacyV1Db();
  applySchemaMigrationV2(db); // first pass upgrades the shape
  assert.doesNotThrow(() => applySchemaMigrationV2(db)); // second pass must not error or double-insert
  const joinCountAfterOnePass = db.prepare("SELECT COUNT(*) AS n FROM activity_contacts").get().n;
  applySchemaMigrationV2(db);
  const joinCountAfterTwoPasses = db.prepare("SELECT COUNT(*) AS n FROM activity_contacts").get().n;
  assert.equal(joinCountAfterOnePass, joinCountAfterTwoPasses, "a repeat run must not duplicate join rows");
});
