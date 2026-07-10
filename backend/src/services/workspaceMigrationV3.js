// v2.1 NEW: the schemaVersion 2 -> 3 CONTENT upgrade for a workspace's OWN
// already-stored SQL rows (backend-spec-v2.1.md section 4: "run migrate2to3
// BEFORE merge whenever an incoming file OR A STORED RECORD is below version
// 3"). This is the direct sibling of services/workspaceMigration.js (the
// 1->2 content layer): a workspace whose contacts/activities were created
// directly through the API (rather than via JSON import) still needs the
// promise carry-over applied to its own resident rows. Gated on
// settings.schemaVersion < 3, so it runs at most once per workspace, lazily,
// at that workspace's next GET /api/bootstrap (routes/bootstrap.js), AFTER
// ensureWorkspaceContentMigrated (a genuinely ancient v1 workspace goes
// 1->2->3 across two sequential lazy passes in one bootstrap call). Real
// stakes this round: v2 is LIVE (master 9171c7e), Lokeya is the second real
// user, so this module runs against real deployed data, not just fixtures.
//
// Design note (S4): rather than re-implement the carry-over/projection rules
// a third time, this module calls migrate2to3 DIRECTLY, treating the
// workspace's own resident rows (assembled via the same listAll() the JSON
// export path uses, so they are exactly Contact[]/Activity[] contract shape)
// as a StoreFile. This makes the JSON-import path and the resident-content
// path provably byte-identical to each other on the server (literally the
// same function call, not just parity-matched logic) - only the CLIENT's own
// migrate2to3 (a separate file, per the standalone-service mandate) is the
// piece that must independently match, and that is S4's actual concern.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as snapshotsRepo from "../db/snapshotsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import { migrate2to3, SCHEMA_VERSION_3 } from "../lib/migrate.js";
import { nowISO } from "../lib/dateUtil.js";

/**
 * Idempotent: a no-op if this workspace is already at schemaVersion 3.
 * Returns null when nothing ran, or counts when it did.
 */
export function ensureWorkspaceContentMigratedV3(db, workspaceId, { userId = null } = {}) {
  const settings = settingsRepo.get(db, workspaceId);
  if (!settings || settings.schemaVersion >= SCHEMA_VERSION_3) return null;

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

  // The pure transform: field defaults, carry-over, and the projection
  // recompute (with the icsSequence/calendarDirty bump), all in one call.
  const migrated = migrate2to3({ schemaVersion: 2, contacts: localContacts, activities: localActivities });

  const localActivityById = new Map(localActivities.map((a) => [a.id, a]));
  const localContactById = new Map(localContacts.map((c) => [c.id, c]));

  let activitiesCarried = 0;
  let activitiesSynthetic = 0;
  let contactsProjected = 0;

  db.exec("BEGIN");
  try {
    snapshotsRepo.writeSnapshot(db, { workspaceId, kind: "pre-migration", fileObj: snapshotObj });

    for (const a of migrated.activities) {
      const before = localActivityById.get(a.id);
      if (!before) {
        // A synthetic carry-over activity minted by migrate2to3 step 2.
        activitiesRepo.upsert(db, workspaceId, a);
        activitiesSynthetic += 1;
      } else if (JSON.stringify(before) !== JSON.stringify(a)) {
        activitiesRepo.upsert(db, workspaceId, a);
        if (before.promiseStatus === "none" && a.promiseStatus === "open") activitiesCarried += 1;
      }
    }
    for (const c of migrated.contacts) {
      const before = localContactById.get(c.id);
      if (before && JSON.stringify(before) !== JSON.stringify(c)) {
        contactsRepo.upsert(db, workspaceId, c);
        contactsProjected += 1;
      }
    }
    settingsRepo.markSchemaVersion(db, workspaceId, SCHEMA_VERSION_3);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  // S5: counts-only, exactly like the v2 B1 fix and workspaceMigration.js's
  // own audit meta. NEVER a carried promise value, a synthetic activity
  // body, or a partner label.
  auditRepo.record(db, {
    workspaceId,
    userId,
    action: "migration.promiseContentUpgrade",
    meta: {
      activitiesCarried,
      activitiesSynthetic,
      contactsProjected,
      activitiesTotal: localActivities.length,
      contactsTotal: localContacts.length,
    },
  });

  return { activitiesCarried, activitiesSynthetic, contactsProjected };
}
