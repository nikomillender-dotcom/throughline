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
export const EVENT_PREFIX = "Event: ";
export const CURRENT_SCHEMA_VERSION = 2;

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
    schemaVersion: CURRENT_SCHEMA_VERSION,
    contacts: (file.contacts || []).map(migrateContactRecord),
    activities: (file.activities || []).map(migrateActivityRecord),
  };
}
