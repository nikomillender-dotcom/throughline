// Settings repository: the workspace Settings singleton (backend-spec-v2.md
// section 3, Fix 2). NEVER written wholesale by import/migration; the only
// writers besides direct saveSettings are lastSyncAt (Fix 2) and, once, the
// v2 userName seed on a fresh workspace's own first migration (section 6.5),
// and the POST /api/import/undo restore (section 7.2, the ONE place undo
// touches Settings, and it is a restore, not an import).
// v2: currentUser (Assignee) -> userName (free text, 1..8 code points).
function rowToSettings(row) {
  return {
    schemaVersion: row.schema_version,
    userName: row.user_name,
    lastBackupAt: row.last_backup_at,
    lastSyncAt: row.last_sync_at,
    cadenceDefaults: {
      new: row.cadence_new,
      warming: row.cadence_warming,
      established: row.cadence_established,
      dormant: row.cadence_dormant,
    },
    alarmTime: row.alarm_time,
    timezone: row.timezone,
    onboardedAt: row.onboarded_at,
    reviewDay: row.review_day,
  };
}

export function get(db, workspaceId) {
  const row = db.prepare("SELECT * FROM settings WHERE workspace_id = ?").get(workspaceId);
  return row ? rowToSettings(row) : null;
}

export function initDefaults(db, workspaceId, settings) {
  db.prepare(
    `INSERT OR IGNORE INTO settings (
      workspace_id, schema_version, user_name, last_backup_at, last_sync_at,
      cadence_new, cadence_warming, cadence_established, cadence_dormant,
      alarm_time, timezone, onboarded_at, review_day
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    workspaceId, settings.schemaVersion, settings.userName, settings.lastBackupAt, settings.lastSyncAt,
    settings.cadenceDefaults.new, settings.cadenceDefaults.warming, settings.cadenceDefaults.established,
    settings.cadenceDefaults.dormant, settings.alarmTime, settings.timezone, settings.onboardedAt,
    settings.reviewDay
  );
  return get(db, workspaceId);
}

/** Shallow-merge patch (never touches schemaVersion; PATCH route already strips it). */
export function patch(db, workspaceId, patchObj) {
  const current = get(db, workspaceId);
  const merged = { ...current, ...patchObj };
  if (patchObj.cadenceDefaults) {
    merged.cadenceDefaults = { ...current.cadenceDefaults, ...patchObj.cadenceDefaults };
  }
  db.prepare(
    `UPDATE settings SET user_name=?, last_backup_at=?, last_sync_at=?,
      cadence_new=?, cadence_warming=?, cadence_established=?, cadence_dormant=?,
      alarm_time=?, timezone=?, onboarded_at=?, review_day=?
     WHERE workspace_id=?`
  ).run(
    merged.userName, merged.lastBackupAt, merged.lastSyncAt,
    merged.cadenceDefaults.new, merged.cadenceDefaults.warming, merged.cadenceDefaults.established,
    merged.cadenceDefaults.dormant, merged.alarmTime, merged.timezone, merged.onboardedAt, merged.reviewDay,
    workspaceId
  );
  return get(db, workspaceId);
}

/** v2 NEW: bumps schema_version once the per-workspace content migration
 * (services/workspaceMigration.js) has finished. Never touches any other
 * field. */
export function markSchemaVersion(db, workspaceId, version) {
  db.prepare("UPDATE settings SET schema_version = ? WHERE workspace_id = ?").run(version, workspaceId);
  return get(db, workspaceId);
}

/** Fix 2 / the ONLY settings write import and migration are allowed to make. */
export function setLastSyncAt(db, workspaceId, iso) {
  db.prepare("UPDATE settings SET last_sync_at = ? WHERE workspace_id = ?").run(iso, workspaceId);
  return get(db, workspaceId);
}

export function setLastBackupAt(db, workspaceId, iso) {
  db.prepare("UPDATE settings SET last_backup_at = ? WHERE workspace_id = ?").run(iso, workspaceId);
  return get(db, workspaceId);
}

/** wipeAll (section 8.8): the Settings singleton resets to defaults too, mirroring the demo adapter's emptyState(). */
export function resetToDefaults(db, workspaceId, defaults) {
  db.prepare(
    `UPDATE settings SET user_name=?, last_backup_at=NULL, last_sync_at=NULL,
      cadence_new=?, cadence_warming=?, cadence_established=?, cadence_dormant=?,
      alarm_time=?, timezone=?, onboarded_at=NULL, review_day=?
     WHERE workspace_id=?`
  ).run(
    defaults.userName, defaults.cadenceDefaults.new, defaults.cadenceDefaults.warming,
    defaults.cadenceDefaults.established, defaults.cadenceDefaults.dormant,
    defaults.alarmTime, defaults.timezone, defaults.reviewDay, workspaceId
  );
  return get(db, workspaceId);
}

/**
 * v2 NEW (section 7.2, POST /api/import/undo): a WHOLESALE restore of every
 * settings field from a pre-import snapshot. This is the one deliberate
 * exception to "settings is never imported wholesale": undoing an import is
 * erasing that import's effects entirely, including whatever lastSyncAt it
 * left behind, which is exactly what "restore, not import" means here.
 */
export function restoreFromSnapshot(db, workspaceId, snapshotSettings) {
  db.prepare(
    `UPDATE settings SET user_name=?, last_backup_at=?, last_sync_at=?,
      cadence_new=?, cadence_warming=?, cadence_established=?, cadence_dormant=?,
      alarm_time=?, timezone=?, onboarded_at=?, review_day=?
     WHERE workspace_id=?`
  ).run(
    snapshotSettings.userName, snapshotSettings.lastBackupAt, snapshotSettings.lastSyncAt,
    snapshotSettings.cadenceDefaults.new, snapshotSettings.cadenceDefaults.warming,
    snapshotSettings.cadenceDefaults.established, snapshotSettings.cadenceDefaults.dormant,
    snapshotSettings.alarmTime, snapshotSettings.timezone, snapshotSettings.onboardedAt,
    snapshotSettings.reviewDay, workspaceId
  );
  return get(db, workspaceId);
}
