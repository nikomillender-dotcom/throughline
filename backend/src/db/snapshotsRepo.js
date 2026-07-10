// Pre-import / pre-migration snapshots, encrypted at rest (section 6, 8.3).
// Stored as encrypted blobs IN the same database file (access-controlled by
// the same auth/authz path as everything else, no separate world-readable
// export directory). wipeAll (section 8.8) deletes these too: "true delete"
// includes snapshots and backups, never a soft flag.
import { newId } from "../lib/uuid.js";
import { nowISO } from "../lib/dateUtil.js";
import { encryptJSON, decryptJSON } from "../lib/crypto.js";

/** Returns { id, fileName }. `id` is internal (used by v2's POST /api/import/undo
 * to find this exact snapshot again); `fileName` is the one surfaced on the
 * wire in MergeResult.snapshotFileName. */
export function writeSnapshot(db, { workspaceId, kind, fileObj }) {
  const id = newId();
  const fileName = `throughline-${kind}-${nowISO().slice(0, 10)}-${id.slice(0, 8)}.json`;
  db.prepare(
    "INSERT INTO snapshots (id, workspace_id, kind, file_name, encrypted_blob, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, workspaceId, kind, fileName, encryptJSON(fileObj), nowISO());
  return { id, fileName };
}

export function listForWorkspace(db, workspaceId) {
  return db
    .prepare("SELECT id, kind, file_name, created_at FROM snapshots WHERE workspace_id = ? ORDER BY created_at DESC")
    .all(workspaceId);
}

export function readSnapshot(db, workspaceId, id) {
  const row = db.prepare("SELECT * FROM snapshots WHERE workspace_id = ? AND id = ?").get(workspaceId, id);
  return row ? decryptJSON(row.encrypted_blob) : null;
}

/** True delete (section 8.8): used by wipeAll, never a soft flag. */
export function deleteAllForWorkspace(db, workspaceId) {
  db.prepare("DELETE FROM snapshots WHERE workspace_id = ?").run(workspaceId);
}
