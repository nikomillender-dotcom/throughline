// THE shared merge algorithm (backend-spec.md section 7.2), used by BOTH
// POST /api/import and the first-login migration (section 6: "The migration
// IS an importAll against a fresh workspace"). One code path, tested once,
// trusted everywhere it runs.
//
// Order of operations, and why it differs in one small way from the spec's
// pseudocode ordering: the spec lists "take a snapshot" before "validate",
// but also says "on any failure change NOTHING". We read "change nothing" as
// covering the snapshot too for a CATASTROPHIC failure (the file does not
// even look like a Throughline backup: bad JSON, wrong app tag, schemaVersion
// above current, missing arrays). For that class of failure we return an
// error and write no snapshot at all (a snapshot of local state ahead of a
// rejected garbage upload is noise, and section 8.3 asks us to keep
// snapshots retention-limited). Once the file passes that shape gate, we take
// the pre-merge snapshot of local state BEFORE touching anything, exactly as
// the spec requires, and THEN run the per-record merge, where an individual
// record's invariant/enum violation is NOT catastrophic: it is routed to
// needsFix, never applied, never dropped, and the rest of the import
// proceeds. This preserves the letter of "never partially apply a REJECTED
// write" (a needsFix record was never accepted in the first place) while
// keeping the substance of "on any failure change nothing" for genuinely
// unrecognized input.
import * as contactsRepo from "../db/contactsRepo.js";
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as snapshotsRepo from "../db/snapshotsRepo.js";
import { validateContact, validateActivity, enforceInv9 } from "../lib/validators.js";
import { migrate1to2, migrate2to3, CURRENT_SCHEMA_VERSION } from "../lib/migrate.js";
import { recomputePromiseProjection } from "./promiseProjection.js";
import { nowISO } from "../lib/dateUtil.js";

// Re-exported (not redeclared): src/lib/migrate.js is the single source of
// truth for the overall "latest schema version" constant (see that file's
// header for why this must never be a second, independently-bumped copy;
// that exact drift class is what B1/S4 exist to prevent this round).
export { CURRENT_SCHEMA_VERSION };

export class ImportShapeError extends Error {}

// v2: jobTitle, eventTag added to the contact diff; eventTag, contactIds,
// archivedAt added to the activity diff (backend-spec-v2.md section 3, 5).
//
// v2.1 (B1 BLOCKER): "promise" and "promiseDueDate" are REMOVED from the
// contact diff. contact.promise/promiseDueDate are a server-maintained
// PROJECTION from v2.1 on (backend-spec-v2.1.md section 3, INV-9); merging
// them as an ordinary lastModified-wins field would let them drift from the
// merged open-activity set on the exact two-user sync path Niko and Lokeya
// use. They are recomputed by recomputePromiseProjection AFTER the merge
// below, never diffed/applied here. activity.promise/promiseDueDate/
// promiseStatus ARE ordinary per-record fields (each activity's own promise
// is real data on that record, ordinary lastModified-wins semantics apply).
const CONTACT_DIFF_FIELDS = [
  "org", "contactName", "jobTitle", "email", "phone", "prong", "stage", "eventTag",
  "nextFollowUpDate", "notes", "assignee", "lastContactDate",
];
const ACTIVITY_DIFF_FIELDS = [
  "title", "date", "prong", "eventTag", "status", "preEts", "notes", "assignee", "contactIds", "archivedAt",
  "promise", "promiseDueDate", "promiseStatus",
];

function diffFields(mine, theirs, fieldList) {
  const out = [];
  for (const f of fieldList) {
    if (JSON.stringify(mine?.[f]) !== JSON.stringify(theirs?.[f])) {
      out.push({ field: f, mine: mine?.[f] ?? null, theirs: theirs?.[f] ?? null });
    }
  }
  return out;
}

function contactLabel(c) {
  return c.contactName ? `${c.org} (${c.contactName})` : c.org;
}
function activityLabel(a) {
  return a.title;
}

/** Shape/version gate. Throws ImportShapeError (never partially applies, never snapshots) on failure. */
export function assertImportShape(file) {
  if (!file || typeof file !== "object") throw new ImportShapeError("This file is not readable as JSON.");
  if (file.app !== "throughline") throw new ImportShapeError("This file does not look like a Throughline backup.");
  if (typeof file.schemaVersion !== "number") throw new ImportShapeError("This file has no schema version.");
  if (file.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new ImportShapeError(
      `This file is from a newer version of Throughline (schema ${file.schemaVersion}) than this server supports (schema ${CURRENT_SCHEMA_VERSION}). Refusing to import rather than silently downgrade.`
    );
  }
  if (!Array.isArray(file.contacts) || !Array.isArray(file.activities)) {
    throw new ImportShapeError("This file is missing partners or activities data.");
  }
  return migrateUp(file);
}

/** Schema upgrade seam (backend-spec-v2.md section 6, extended by
 * backend-spec-v2.1.md section 4): accepts any schemaVersion at or below
 * current and chains the upgrades in order (1->2->3). A v3 file is already
 * current and passes through unchanged. */
function migrateUp(file) {
  let f = file;
  if (f.schemaVersion === 1) f = migrate1to2(f);
  if (f.schemaVersion === 2) f = migrate2to3(f);
  return f;
}

function mergeOneKind({ kind, localList, incomingList, lastSyncAt, diffFieldsList, labelFn, validate }) {
  const localById = new Map(localList.map((r) => [r.id, r]));
  const added = [];
  const updated = [];
  const conflicts = [];
  const needsFix = [];
  const toApply = [];

  for (const incoming of incomingList) {
    const problems = validate(incoming);
    if (problems.length) {
      needsFix.push({
        id: incoming.id,
        kind,
        label: labelFn(incoming),
        fields: [{ field: "problem", mine: null, theirs: problems.join("; ") }],
      });
      continue;
    }
    const local = localById.get(incoming.id);
    if (!local) {
      added.push({ id: incoming.id, kind, label: labelFn(incoming), fields: [] });
      toApply.push(incoming);
      continue;
    }
    const fields = diffFields(local, incoming, diffFieldsList);
    if (fields.length === 0) continue; // identical, no-op

    if (!lastSyncAt) {
      // First-ever merge (Fix 3): surface every difference as a conflict, never auto-apply.
      conflicts.push({ id: incoming.id, kind, label: labelFn(incoming), fields });
      continue;
    }
    const localChanged = local.lastModified > lastSyncAt;
    const incomingChanged = incoming.lastModified > lastSyncAt;
    if (localChanged && incomingChanged) {
      conflicts.push({ id: incoming.id, kind, label: labelFn(incoming), fields });
    } else if (!localChanged && incomingChanged) {
      // Fix A2: `updated` means "local was replaced". mine = old local, theirs = new applied.
      updated.push({ id: incoming.id, kind, label: labelFn(incoming), fields });
      toApply.push(incoming);
    }
    // else: local is the newer one (or neither changed); local wins silently, NOT listed (Fix A2).
  }

  return { added, updated, conflicts, needsFix, toApply };
}

/**
 * Runs the shared merge for one workspace. `file` must already have passed
 * assertImportShape. Writes the pre-merge snapshot, applies clean adds/
 * updates, leaves conflicts and needsFix unapplied, and makes the ONLY
 * settings write `lastSyncAt := now` (Fix 2). Returns a MergeResult.
 */
export function runMerge(db, { workspaceId, file, snapshotKind = "pre-import" }) {
  const localContacts = contactsRepo.listAll(db, workspaceId);
  const localActivities = activitiesRepo.listAll(db, workspaceId);
  const settings = settingsRepo.get(db, workspaceId);

  const snapshotObj = {
    app: "throughline",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: nowISO(),
    settings,
    contacts: localContacts,
    activities: localActivities,
    sequences: [],
    weeklyThree: [],
  };
  const { id: snapshotId, fileName: snapshotFileName } = snapshotsRepo.writeSnapshot(db, {
    workspaceId, kind: snapshotKind, fileObj: snapshotObj,
  });

  const lastSyncAt = settings.lastSyncAt;

  // v2.1: repair (never reject) an incoming activity's promise/promiseStatus
  // pair BEFORE validating/diffing it (backend-spec-v2.1.md section 4's
  // referential-integrity paragraph: "repaired conservatively... or routed
  // to needsFix"). This is the "repaired conservatively" branch; a record
  // that is STILL inconsistent after this (a genuinely bad enum value, not
  // an emptying-text/no-status case enforceInv9 already fixes) still fails
  // validateActivity's INV-9 safety net below and is routed to needsFix.
  const incomingActivities = (file.activities || []).map(enforceInv9);

  const contactsResult = mergeOneKind({
    kind: "contact",
    localList: localContacts,
    incomingList: file.contacts,
    lastSyncAt,
    diffFieldsList: CONTACT_DIFF_FIELDS,
    labelFn: contactLabel,
    validate: validateContact,
  });
  const activitiesResult = mergeOneKind({
    kind: "activity",
    localList: localActivities,
    incomingList: incomingActivities,
    lastSyncAt,
    diffFieldsList: ACTIVITY_DIFF_FIELDS,
    labelFn: activityLabel,
    validate: validateActivity,
  });

  // B1 (BLOCKER) + S3: apply the merge, scrub, re-project, and bump
  // lastSyncAt all inside ONE transaction, so contact.promise/
  // promiseDueDate/nextFollowUpDate never merge as an ordinary field and
  // never read a half-updated state (backend-spec-v2.1.md section 4).
  db.exec("BEGIN");
  try {
    for (const rec of contactsResult.toApply) contactsRepo.upsert(db, workspaceId, rec);
    for (const rec of activitiesResult.toApply) activitiesRepo.upsert(db, workspaceId, rec);

    // v2 INV-8 (backend-spec-v2.md section 6): after the merge, silently
    // scrub any contactIds entry that no longer resolves to a contact in
    // this workspace (a dangling id from a partial export). Never routed to
    // needsFix; this runs over the WHOLE workspace, not just freshly merged
    // records, since a dangling id can also point at a contact this same
    // import just removed via a conflict/needsFix path.
    activitiesRepo.scrubDanglingContactIds(db, workspaceId);

    // B1 (BLOCKER): re-project EVERY contact against the COMBINED
    // (post-merge) activity set, reconciling nextFollowUpDate (INV-6) and
    // bumping icsSequence/calendarDirty (S3) on any contact whose date
    // changed. contact.promise/promiseDueDate are NEVER merged as an
    // ordinary lastModified-wins field (see CONTACT_DIFF_FIELDS above);
    // this is their only path to a new value on import. "Recomputing ALL
    // contacts is the safe cheap version" per the spec.
    for (const c of contactsRepo.listAll(db, workspaceId)) {
      recomputePromiseProjection(db, workspaceId, c.id);
    }

    // Fix 2: the ONLY settings write on import/migration is lastSyncAt.
    settingsRepo.setLastSyncAt(db, workspaceId, nowISO());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return {
    added: [...contactsResult.added, ...activitiesResult.added],
    updated: [...contactsResult.updated, ...activitiesResult.updated],
    conflicts: [...contactsResult.conflicts, ...activitiesResult.conflicts],
    needsFix: [...contactsResult.needsFix, ...activitiesResult.needsFix],
    snapshotFileName,
    // Internal only, NOT part of the frozen MergeResult wire contract (which
    // has exactly the five fields above). Callers that need to track "the
    // last import's snapshot" for POST /api/import/undo read this and then
    // MUST strip it before sending a response; see toWireMergeResult below.
    _snapshotId: snapshotId,
  };
}

/** Strips internal-only fields before a MergeResult goes out over the wire,
 * so the frozen contract shape stays exact (backend-spec-v2.md section 5). */
export function toWireMergeResult(result) {
  const { _snapshotId, ...wire } = result;
  return wire;
}
