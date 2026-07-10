// v2 NEW: the schemaVersion 1 -> 2 CONTENT upgrade for a workspace's OWN
// already-stored SQL rows (backend-spec-v2.md section 6: the upgrade step
// "runs BEFORE the merge whenever an incoming file (OR A STORED RECORD) is
// at version 1"). This is distinct from the other two migration layers in
// this service:
//   - src/db/schemaMigrationV2.js: SQL COLUMN shape only (ALTER TABLE ADD
//     COLUMN with a blank/null default). It cannot tell "a genuinely v2
//     record with an empty eventTag" apart from "a v1 record that just got a
//     blank default column added", because both look identical once the
//     column exists. Only inspecting the actual `notes` text can tell them
//     apart.
//   - src/lib/migrate.js migrate1to2: the JSON-ingest transform used by
//     services/merge.js for an imported or staged v1 StoreFile.
// This module is the third leg: for a workspace whose contacts/activities
// were created directly through the v1 API (PUT /api/contacts,
// PUT /api/activities) rather than via JSON import, and so may still carry
// the "Event: X" notes hack. Gated on settings.schemaVersion < 2 so it runs
// at most once per workspace, lazily, at that workspace's next
// GET /api/bootstrap (routes/bootstrap.js). Writes a pre-migration snapshot
// BEFORE persisting anything, exactly like every other migration/import path
// here: this migration is one-way on the content it touches (a wiped
// freehand note has no other backup), so it needs the same rollback floor.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as snapshotsRepo from "../db/snapshotsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import { backfillEventTagFromNotes, SCHEMA_VERSION_2 } from "../lib/migrate.js";
import { nowISO } from "../lib/dateUtil.js";

/**
 * Idempotent: a no-op if this workspace is already at schemaVersion 2 (the
 * common case, since every fresh workspace is created at 3 now; this only
 * fires for a genuinely pre-v2 workspace). Returns null when nothing ran, or
 * { contactsTouched, activitiesTouched } when it did. Gated on exactly
 * SCHEMA_VERSION_2, NOT the overall CURRENT_SCHEMA_VERSION (now 3): this
 * module is specifically the 1->2 content-migration layer, distinct from
 * workspaceMigrationV3.js's 2->3 layer (see src/lib/migrate.js's header for
 * why these are three separate constants).
 */
export function ensureWorkspaceContentMigrated(db, workspaceId, { userId = null } = {}) {
  const settings = settingsRepo.get(db, workspaceId);
  if (!settings || settings.schemaVersion >= SCHEMA_VERSION_2) return null;

  const localContacts = contactsRepo.listAll(db, workspaceId);
  const localActivities = activitiesRepo.listAll(db, workspaceId);

  const snapshotObj = {
    app: "throughline",
    schemaVersion: settings.schemaVersion,
    exportedAt: nowISO(),
    settings,
    contacts: localContacts,
    activities: localActivities,
    sequences: [],
    weeklyThree: [],
  };

  let contactsTouched = 0;
  let activitiesTouched = 0;

  db.exec("BEGIN");
  try {
    snapshotsRepo.writeSnapshot(db, { workspaceId, kind: "pre-migration", fileObj: snapshotObj });

    for (const c of localContacts) {
      const { eventTag, notes } = backfillEventTagFromNotes(c.notes);
      if (eventTag !== c.eventTag || notes !== c.notes) {
        contactsRepo.upsert(db, workspaceId, { ...c, eventTag, notes });
        contactsTouched += 1;
      }
    }
    for (const a of localActivities) {
      const { eventTag, notes } = backfillEventTagFromNotes(a.notes);
      if (eventTag !== a.eventTag || notes !== a.notes) {
        activitiesRepo.upsert(db, workspaceId, { ...a, eventTag, notes });
        activitiesTouched += 1;
      }
    }
    settingsRepo.markSchemaVersion(db, workspaceId, SCHEMA_VERSION_2);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  // Metric-only meta (counts, never note text or a matched substring),
  // consistent with the PII posture applied everywhere else in this service.
  auditRepo.record(db, {
    workspaceId,
    userId,
    action: "migration.contentUpgrade",
    meta: {
      contactsTouched,
      activitiesTouched,
      contactsTotal: localContacts.length,
      activitiesTotal: localActivities.length,
    },
  });

  return { contactsTouched, activitiesTouched };
}
