// Proves the SQL-shape upgrade (src/db/schemaMigrationV3.js) against a
// GENUINE v2-shaped database (the shipped, live-in-production shape: no
// promise_enc/promise_due_date/promise_status columns on activities), not
// just a fresh v3 schema.sql (which would make the shim a trivial no-op and
// prove nothing). This is the real stakes this round: v2 is live (master
// 9171c7e), Lokeya is the second real user, so a real deployed .sqlite file
// looks exactly like buildLegacyV2Db() below.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { applySchemaMigrationV3 } from "../src/db/schemaMigrationV3.js";

function buildLegacyV2Db() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    CREATE TABLE activities (
      id TEXT NOT NULL, workspace_id TEXT NOT NULL, date TEXT NOT NULL, title TEXT NOT NULL,
      prong TEXT NOT NULL, event_tag TEXT NOT NULL DEFAULT '', deliverable_code TEXT,
      pre_ets INTEGER NOT NULL, status TEXT NOT NULL, partner_types TEXT NOT NULL DEFAULT '[]',
      report_paragraph TEXT NOT NULL DEFAULT '', paste_target TEXT NOT NULL DEFAULT '',
      quarter_key TEXT NOT NULL, assignee TEXT NOT NULL, source TEXT NOT NULL, notes_enc BLOB,
      archived_at TEXT, created_at TEXT NOT NULL, last_modified TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
  `);
  return db;
}

test("applySchemaMigrationV3 adds promise_enc/promise_due_date/promise_status to a genuine legacy v2 activities table", () => {
  const db = buildLegacyV2Db();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run("ws-1", "2026-01-01T00:00:00.000Z");
  db.prepare(
    `INSERT INTO activities (id, workspace_id, date, title, prong, pre_ets, status, quarter_key, assignee, source, created_at, last_modified)
     VALUES ('a1', 'ws-1', '2026-06-20', 'Legacy v2 activity', 'community', 1, 'completed', '2026-Q3', 'niko', 'manual', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  ).run();

  const before = db.prepare("PRAGMA table_info(activities)").all().map((c) => c.name);
  assert.ok(!before.includes("promise_enc"), "fixture must genuinely lack the v2.1 columns before the shim runs");

  applySchemaMigrationV3(db);

  const cols = db.prepare("PRAGMA table_info(activities)").all().map((c) => c.name);
  assert.ok(cols.includes("promise_enc"));
  assert.ok(cols.includes("promise_due_date"));
  assert.ok(cols.includes("promise_status"));

  const row = db.prepare("SELECT * FROM activities WHERE id = 'a1'").get();
  assert.equal(row.promise_enc, null, "existing rows default promise_enc to NULL, matching an empty promise");
  assert.equal(row.promise_due_date, null);
  assert.equal(row.promise_status, "none", "existing rows default promise_status to 'none' (INV-9 consistent by construction)");
});

test("applySchemaMigrationV3 is a no-op against a database already on the v3 shape", () => {
  const db = buildLegacyV2Db();
  applySchemaMigrationV3(db);
  assert.doesNotThrow(() => applySchemaMigrationV3(db));
  const cols = db.prepare("PRAGMA table_info(activities)").all().map((c) => c.name);
  assert.equal(cols.filter((c) => c === "promise_enc").length, 1, "a repeat run must not duplicate the column");
});

test("the column-level enum CHECK on the ALTER-migrated promise_status still rejects a bad value", () => {
  const db = buildLegacyV2Db();
  applySchemaMigrationV3(db);
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run("ws-1", "2026-01-01T00:00:00.000Z");
  assert.throws(() => {
    db.prepare(
      `INSERT INTO activities (id, workspace_id, date, title, prong, pre_ets, status, quarter_key, assignee, source, created_at, last_modified, promise_status)
       VALUES ('bad', 'ws-1', '2026-06-20', 'x', 'community', 1, 'completed', '2026-Q3', 'niko', 'manual', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'not-a-real-status')`
    ).run();
  }, /CHECK constraint failed/);
});
