// SQL-shape upgrade for a REAL pre-existing v2 database file (backend-spec-
// v2.1.md section 2.5, B2 BLOCKER), the same story as schemaMigrationV2.js
// one release ago: `CREATE TABLE IF NOT EXISTS` never touches a table that
// already exists with the OLD (v2) column shape, so a genuinely deployed v2
// .sqlite file (this matters NOW: v2 is live in production, Lokeya is the
// second real user) needs real `ALTER TABLE` statements to grow the new
// promise columns on `activities`. Guarded by a column-existence check per
// statement, so it is a complete no-op against a database already on the v3
// shape (every fresh test database, and any database that has already been
// through this once).
//
// Deliberate limitation, documented in schema.sql's header too: SQLite's
// ALTER TABLE ADD COLUMN cannot add a table-level, multi-column CHECK
// constraint (the INV-9 "promise_status consistent with promise_enc" rule)
// without a full table rebuild, and this codebase's policy (set by
// schemaMigrationV2.js) is to never do a destructive-shaped ALTER. So an
// ALTER-migrated activities table gets a column-level CHECK on promise_status
// alone (the enum) but not the cross-column INV-9 CHECK; INV-9 itself is
// still enforced on every write path by src/lib/validators.js's
// enforceInv9, which every route in this build applies before persisting.
export function applySchemaMigrationV3(db) {
  migrateActivitiesPromiseColumns(db);
}

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
}

function migrateActivitiesPromiseColumns(db) {
  const cols = columnNames(db, "activities");
  if (!cols.includes("promise_enc")) {
    db.exec("ALTER TABLE activities ADD COLUMN promise_enc BLOB");
  }
  if (!cols.includes("promise_due_date")) {
    db.exec("ALTER TABLE activities ADD COLUMN promise_due_date TEXT");
  }
  if (!cols.includes("promise_status")) {
    db.exec(
      "ALTER TABLE activities ADD COLUMN promise_status TEXT NOT NULL DEFAULT 'none' CHECK (promise_status IN ('none','open','kept','cleared'))"
    );
  }
}
