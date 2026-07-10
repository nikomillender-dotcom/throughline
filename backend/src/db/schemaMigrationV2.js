// SQL-shape upgrade for a REAL pre-existing v1 database file (as opposed to
// the CONTENT-level migrate1to2 in src/lib/migrate.js, which transforms
// record VALUES like the "Event: " notes hack). schema.sql's
// `CREATE TABLE IF NOT EXISTS` never touches a table that already exists
// with the OLD (v1) column shape, so a genuinely deployed v1 .sqlite file
// needs real `ALTER TABLE` statements to grow the new v2 columns. This
// module is that shim: it runs once at every connection open (getDb() and
// openTestDb() in connection.js), is guarded by a column-existence check per
// statement, and is therefore a complete no-op against a database that is
// already on the v2 shape (every fresh test database, and any database that
// has already been through this once). It never DROPs a legacy column
// (contact_id on activities, current_user on settings): those are left in
// place, unused, as a cheap rollback floor, since dropping a column is a
// one-way door this module has no reason to walk through.
export function applySchemaMigrationV2(db) {
  migrateContacts(db);
  migrateActivities(db);
  migrateSettings(db);
}

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
}

function migrateContacts(db) {
  const cols = columnNames(db, "contacts");
  if (!cols.includes("job_title")) {
    db.exec("ALTER TABLE contacts ADD COLUMN job_title TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes("event_tag")) {
    db.exec("ALTER TABLE contacts ADD COLUMN event_tag TEXT NOT NULL DEFAULT ''");
  }
}

function migrateActivities(db) {
  const cols = columnNames(db, "activities");
  if (!cols.includes("event_tag")) {
    db.exec("ALTER TABLE activities ADD COLUMN event_tag TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes("archived_at")) {
    db.exec("ALTER TABLE activities ADD COLUMN archived_at TEXT");
  }
  // v1 -> v2: contactId (scalar column) -> contactIds[] (the activity_contacts
  // join table). A legacy `contact_id` column surviving on this table is the
  // signal that this database predates the join table, so backfill it once;
  // INSERT OR IGNORE makes a repeat run harmless.
  if (cols.includes("contact_id")) {
    db.exec(
      `INSERT OR IGNORE INTO activity_contacts (workspace_id, activity_id, contact_id)
       SELECT workspace_id, id, contact_id FROM activities WHERE contact_id IS NOT NULL`
    );
  }
}

function migrateSettings(db) {
  const cols = columnNames(db, "settings");
  if (!cols.includes("user_name")) {
    db.exec("ALTER TABLE settings ADD COLUMN user_name TEXT NOT NULL DEFAULT 'Niko'");
    // v1 -> v2: currentUser (Assignee enum) -> userName (free text). Backfill
    // the closed-enum value into its display-name form for every existing
    // workspace row in one statement; a later real userName edit by the user
    // simply overwrites this seed via saveSettings, same as any other field.
    if (cols.includes("current_user")) {
      db.exec("UPDATE settings SET user_name = CASE current_user WHEN 'lokeya' THEN 'Lokeya' ELSE 'Niko' END");
    }
  }
}
