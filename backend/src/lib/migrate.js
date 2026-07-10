// migrate1to2: the schemaVersion 1 -> 2 content upgrade (backend-spec-v2.md
// section 6), identical in rule text to frontend-spec-v2.md section 13. This
// is a deliberate parity copy per the standalone-service mandate (see
// src/lib/validators.js's header): the backend never imports Lysithea's
// tree, it re-implements the SAME rules from its own copy of the spec.
//
// Frederick finding 1 (BLOCKER, folded into the spec before this was built):
// the "Event: X" quick-capture hack is the ONLY v1 writer that ever put the
// whole notes value into that shape; the partner form's freehand notes can
// legitimately start with "Event: " and continue with real content. A blind
// promote-and-wipe destroys that note and can push far more than 80 chars
// into a 0..80 eventTag field. The fix implemented here is conservative and
// capped: promote to eventTag ONLY when notes match the EXACT quick-capture
// shape (starts with "Event: ", single line, remainder <= 80 chars).
// Anything else leaves notes untouched.
//
// migrate2to3: the schemaVersion 2 -> 3 content upgrade (backend-spec-v2.1.md
// section 4, the promise data model), added this round. Three DISTINCT
// version constants on purpose, never one shared "current version" symbol
// reused for different gates (a real risk: services/workspaceMigration.js's
// existing v1->v2 content-migration gate must keep targeting exactly 2 even
// though the workspace's overall CURRENT_SCHEMA_VERSION is now 3):
//   - SCHEMA_VERSION_2: the exact target of migrate1to2 and of
//     workspaceMigration.js's per-workspace content gate.
//   - SCHEMA_VERSION_3: the exact target of migrate2to3 and of
//     workspaceMigrationV3.js's per-workspace content gate.
//   - CURRENT_SCHEMA_VERSION: the latest overall version (3), used by
//     services/merge.js's "reject anything newer than we support" gate and
//     as the terminal state of the migrateUp chain.
import { newId, carryoverIdFor } from "./uuid.js";
import { nowISO, todayStr } from "./dateUtil.js";
import { quarterKeyFor } from "./quarterUtil.js";
import { enforceInv9 } from "./validators.js";
import {
  pickMostRecentNonePromiseActivity,
  pickOpenPromiseProjection,
  buildSyntheticCarryOverActivity,
} from "./promiseRules.js";
import { bumpIfChanged } from "./calendarSequence.js";

export const EVENT_PREFIX = "Event: ";
export const SCHEMA_VERSION_2 = 2;
export const SCHEMA_VERSION_3 = 3;
export const CURRENT_SCHEMA_VERSION = SCHEMA_VERSION_3;

/** Truncate a string to 8 Unicode code points (not UTF-16 units), so a simple
 * emoji counts as 1 the same way both client and server agree it should
 * (backend-spec-v2.md section 8, INV-8). */
export function truncate8(s) {
  return [...String(s ?? "")].slice(0, 8).join("");
}

/**
 * Conservative, capped "Event: X" -> eventTag backfill for one notes value.
 * Returns { eventTag, notes }. Idempotent: calling this again on its own
 * output (notes already stripped, or never matched) returns the same shape.
 */
export function backfillEventTagFromNotes(notes) {
  const safeNotes = typeof notes === "string" ? notes : "";
  if (!safeNotes.startsWith(EVENT_PREFIX)) return { eventTag: "", notes: safeNotes };
  if (safeNotes.includes("\n") || safeNotes.includes("\r")) return { eventTag: "", notes: safeNotes }; // multi-line: not the quick-capture shape
  const remainder = safeNotes.slice(EVENT_PREFIX.length).trim();
  if (remainder.length === 0 || remainder.length > 80) return { eventTag: "", notes: safeNotes }; // empty or over-length: not the safe shape
  return { eventTag: remainder.slice(0, 80), notes: "" };
}

/**
 * Migrate one v1-shaped Contact-like object to v2 shape. Idempotent: once a
 * record has an `eventTag` key at all (even ""), a second pass never touches
 * `notes` again, because the presence of the key IS the "already migrated"
 * signal (a genuine v1 export's Contact objects never carry this key).
 */
export function migrateContactRecord(c) {
  const alreadyMigrated = c.eventTag !== undefined;
  const { eventTag, notes } = alreadyMigrated
    ? { eventTag: c.eventTag, notes: c.notes }
    : backfillEventTagFromNotes(c.notes);
  return {
    ...c,
    jobTitle: c.jobTitle ?? "",
    eventTag,
    notes,
  };
}

/**
 * Migrate one v1-shaped Activity-like object to v2 shape: contactId (scalar)
 * -> contactIds[] (drop contactId), eventTag backfill (same conservative
 * rule as contacts), archivedAt defaults to null.
 */
export function migrateActivityRecord(a) {
  const alreadyMigrated = a.eventTag !== undefined;
  const { eventTag, notes } = alreadyMigrated
    ? { eventTag: a.eventTag, notes: a.notes }
    : backfillEventTagFromNotes(a.notes);
  const contactIds = a.contactIds !== undefined ? a.contactIds : a.contactId ? [a.contactId] : [];
  const { contactId, ...rest } = a;
  return {
    ...rest,
    contactIds,
    eventTag,
    notes,
    archivedAt: a.archivedAt !== undefined ? a.archivedAt : null,
  };
}

/**
 * The userName seed rule (section 6.5): Settings is NEVER imported wholesale
 * (Fix 2 stands in v2), but the workspace's OWN first-ever migration (the
 * trial owner's own backup landing in their fresh workspace) is the ONE
 * place a userName seed is allowed. This function only DERIVES the seed
 * value; the caller (the bootstrap-triggered first-login migration path,
 * see routes/bootstrap.js) decides whether this is genuinely that one-time
 * case (a fresh workspace, i.e. lastSyncAt was null before this merge) and
 * applies it explicitly. A later import from the other person's phone must
 * never call this again.
 */
export function seedUserNameFrom(v1Settings) {
  const name = v1Settings?.currentUser === "lokeya" ? "Lokeya" : "Niko";
  return truncate8(name);
}

/**
 * Migrate a whole v1-shaped StoreFile to v2 shape. Deliberately does NOT
 * touch `settings` (see seedUserNameFrom above and Fix 2): Settings is never
 * written wholesale by an import or migration, so this function only
 * upgrades the per-record arrays and bumps schemaVersion. A no-op (returns
 * the file unchanged) for anything not at schemaVersion 1, so it is safe to
 * call defensively without an outer gate.
 */
export function migrate1to2(file) {
  if (!file || file.schemaVersion !== 1) return file;
  return {
    ...file,
    schemaVersion: SCHEMA_VERSION_2,
    contacts: (file.contacts || []).map(migrateContactRecord),
    activities: (file.activities || []).map(migrateActivityRecord),
  };
}

// ============================================================
// migrate2to3 (backend-spec-v2.1.md section 4): the promise data model.
// ============================================================

/**
 * v2.1 field defaults (section 4 step 1): every activity gets
 * promise/promiseDueDate/promiseStatus if absent. Applies enforceInv9
 * defensively at the end (the defaults themselves are already INV-9
 * consistent by construction, this is belt-and-suspenders).
 */
export function migrateActivityRecordV3(a) {
  const withDefaults = {
    ...a,
    promise: a.promise !== undefined ? a.promise : "",
    promiseDueDate: a.promiseDueDate !== undefined ? a.promiseDueDate : null,
    promiseStatus: a.promiseStatus !== undefined ? a.promiseStatus : "none",
  };
  return enforceInv9(withDefaults);
}

/**
 * Migrate a whole v2-shaped StoreFile to v3 shape (backend-spec-v2.1.md
 * section 4): (1) field defaults on every activity, (2) lossless carry-over
 * of each contact's existing (pre-v2.1) `promise` onto its most-recent
 * eligible activity or a synthetic carry-over activity, idempotent via the
 * "already carried" guard, (3) recompute the promise projection for every
 * contact (reproduces the carried values exactly, so step 2 is lossless),
 * reconciling nextFollowUpDate per INV-6 and bumping icsSequence/
 * calendarDirty when it changes (S3). A no-op (returns the file unchanged)
 * for anything not at schemaVersion 2, so it is safe to call defensively
 * without an outer gate, same convention as migrate1to2.
 *
 * S4: steps 2 and 3 are built ENTIRELY from the shared pure functions in
 * src/lib/promiseRules.js and src/lib/calendarSequence.js, the same ones
 * src/services/promiseProjection.js (the live DB-backed projection) calls,
 * so there is exactly one implementation of each pinned rule on the server
 * side. src/services/workspaceMigrationV3.js reuses THIS function directly
 * (not a re-implementation) against a workspace's own resident DB rows,
 * treated as a StoreFile, so the JSON-import path and the resident-content
 * path are provably byte-identical to each other (literally the same call).
 */
export function migrate2to3(file) {
  if (!file || file.schemaVersion !== 2) return file;

  const activities = (file.activities || []).map(migrateActivityRecordV3);
  const contacts = file.contacts || [];
  const today = todayStr();

  // Step 2: carry over each contact's existing `promise` onto an activity.
  for (const contact of contacts) {
    if (!contact.promise) continue; // nothing to carry

    const alreadyCarried = activities.some(
      (act) =>
        !act.archivedAt &&
        act.promiseStatus === "open" &&
        act.promise === contact.promise &&
        Array.isArray(act.contactIds) &&
        act.contactIds.includes(contact.id)
    );
    if (alreadyCarried) continue;

    const candidates = activities.filter(
      (act) =>
        !act.archivedAt &&
        act.promiseStatus === "none" &&
        Array.isArray(act.contactIds) &&
        act.contactIds.includes(contact.id)
    );
    const target = pickMostRecentNonePromiseActivity(candidates);
    if (target) {
      target.promise = contact.promise;
      target.promiseDueDate = contact.promiseDueDate ?? null;
      target.promiseStatus = "open";
    } else {
      // SF2 fix: the synthetic id MUST be deterministic so re-importing a
      // pre-v2.1 backup collapses onto the existing carried activity instead
      // of minting a duplicate. Uses a UUID v5 derived from the contact id
      // (passes INV-4 validation). The client uses `carryover-<contactId>`
      // which is non-UUID but acceptable in localStorage (no server validator).
      // Both share the same "already carried" content-based guard for cross-
      // store idempotency; the deterministic id adds same-store idempotency
      // across repeated imports.
      activities.push(buildSyntheticCarryOverActivity({
        contact, today,
        newId: () => carryoverIdFor(contact.id),
        nowISO, quarterKeyFor,
      }));
    }
  }

  // Step 3: recompute the projection for every contact against the
  // now-updated activity set; reconcile nextFollowUpDate (INV-6) and bump
  // icsSequence/calendarDirty when it changes (S3).
  const newContacts = contacts.map((contact) => {
    const attached = activities.filter(
      (act) =>
        !act.archivedAt &&
        act.promiseStatus === "open" &&
        Array.isArray(act.contactIds) &&
        act.contactIds.includes(contact.id)
    );
    const pick = pickOpenPromiseProjection(attached);
    const newPromise = pick ? pick.promise : "";
    const newPromiseDueDate = pick ? pick.promiseDueDate ?? null : null;

    let nextFollowUpDate = contact.nextFollowUpDate;
    if (newPromiseDueDate) nextFollowUpDate = newPromiseDueDate;

    const bump = bumpIfChanged(contact.nextFollowUpDate, contact.icsSequence, nextFollowUpDate);

    return {
      ...contact,
      promise: newPromise,
      promiseDueDate: newPromiseDueDate,
      nextFollowUpDate,
      icsSequence: bump.changed ? bump.icsSequence : contact.icsSequence,
      calendarDirty: bump.changed ? true : contact.calendarDirty,
    };
  });

  return {
    ...file,
    schemaVersion: SCHEMA_VERSION_3,
    activities,
    contacts: newContacts,
  };
}
