// Settings repository: the workspace Settings singleton (backend-spec.md
// section 3, Fix 2). NEVER written wholesale by import/migration; the only
// writer besides direct saveSettings is lastSyncAt.
function rowToSettings(row) {
  return {
    schemaVersion: row.schema_version,
    currentUser: row.current_user,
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
      workspace_id, schema_version, current_user, last_backup_at, last_sync_at,
      cadence_new, cadence_warming, cadence_established, cadence_dormant,
      alarm_time, timezone, onboarded_at, review_day
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    workspaceId, settings.schemaVersion, settings.currentUser, settings.lastBackupAt, settings.lastSyncAt,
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
    `UPDATE settings SET current_user=?, last_backup_at=?, last_sync_at=?,
      cadence_new=?, cadence_warming=?, cadence_established=?, cadence_dormant=?,
      alarm_time=?, timezone=?, onboarded_at=?, review_day=?
     WHERE workspace_id=?`
  ).run(
    merged.currentUser, merged.lastBackupAt, merged.lastSyncAt,
    merged.cadenceDefaults.new, merged.cadenceDefaults.warming, merged.cadenceDefaults.established,
    merged.cadenceDefaults.dormant, merged.alarmTime, merged.timezone, merged.onboardedAt, merged.reviewDay,
    workspaceId
  );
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
    `UPDATE settings SET current_user=?, last_backup_at=NULL, last_sync_at=NULL,
      cadence_new=?, cadence_warming=?, cadence_established=?, cadence_dormant=?,
      alarm_time=?, timezone=?, onboarded_at=NULL, review_day=?
     WHERE workspace_id=?`
  ).run(
    defaults.currentUser, defaults.cadenceDefaults.new, defaults.cadenceDefaults.warming,
    defaults.cadenceDefaults.established, defaults.cadenceDefaults.dormant,
    defaults.alarmTime, defaults.timezone, defaults.reviewDay, workspaceId
  );
  return get(db, workspaceId);
}
