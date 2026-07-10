// The schemaVersion 1 -> 2 migration (frontend-spec-v2.md section 13).
// Shared by BOTH LocalStorageDataStore.init() and importAll() so an old
// backup file upgrades exactly the same way a resident store does.
//
// CONSERVATIVE eventTag backfill (Frederick pre-flag BLOCKER 1): the ONLY
// v1 writer that ever stored the whole notes value as "Event: X" was
// quickCapture.js. The partner form's freehand notes textarea (up to 1000
// chars) can legitimately start with "Event: " and continue with real
// content, so a blind promote-and-wipe would destroy hand-written notes and
// could shove ~993 characters into the 80-char eventTag field (INV-8).
// Promote to eventTag ONLY when notes matches the exact quick-capture shape:
// starts with "Event: ", is a single line (no embedded newline), and the
// remainder is <= 80 characters. Every other case leaves notes untouched.

const EVENT_PREFIX = "Event: ";

/** Promotes notes -> eventTag ONLY on an exact quick-capture-shape match;
 *  otherwise leaves notes alone. Returns { eventTag, notes }.
 *  MUST be byte-identical in logic to backend/src/lib/migrate.js
 *  backfillEventTagFromNotes (Frederick S2). */
function backfillEventTag(record) {
  const notes = typeof record.notes === "string" ? record.notes : "";
  if (record.eventTag) {
    // Already has a real eventTag (e.g. re-running migration, or a v2 record
    // that slipped through); never overwrite it.
    return { ...record, eventTag: record.eventTag };
  }
  if (!notes.startsWith(EVENT_PREFIX)) return { ...record, eventTag: "" };
  if (notes.includes("\n") || notes.includes("\r")) return { ...record, eventTag: "" }; // multi-line: not the quick-capture shape
  const remainder = notes.slice(EVENT_PREFIX.length).trim();
  if (remainder.length === 0 || remainder.length > 80) return { ...record, eventTag: "" }; // empty or over-length: not the safe shape
  const tag = remainder.slice(0, 80); // defensively hard-capped
  return { ...record, eventTag: tag, notes: "" };
}

const CURRENT_USER_DISPLAY = { niko: "Niko", lokeya: "Lokeya" };

/** Non-empty fallback (Frederick WATCH 10, INV-8 min 1 code point). */
function displayNameFor(currentUser) {
  return CURRENT_USER_DISPLAY[currentUser] || "You";
}

/** Truncate to 8 CODE POINTS (never UTF-16 units), always non-empty. */
export function truncate8(s) {
  const chars = [...String(s || "")];
  const truncated = chars.slice(0, 8).join("");
  return truncated || "You";
}

/**
 * Migrate a v1-shaped store or backup-file object up to v2. Returns a NEW
 * object; never mutates the input. Idempotent: an already-v2 shape is
 * returned as-is (shallow pass-through), so calling this twice is safe.
 */
export function migrate1to2(state) {
  if (!state) return state;
  const alreadyV2 = state.schemaVersion === 2 && state.settings && state.settings.schemaVersion === 2;
  if (alreadyV2) return state;

  const contacts = (state.contacts || []).map((c) => {
    const withTag = backfillEventTag(c);
    return {
      ...withTag,
      jobTitle: typeof withTag.jobTitle === "string" ? withTag.jobTitle : "",
    };
  });

  const activities = (state.activities || []).map((a) => {
    const withTag = backfillEventTag(a);
    const contactIds = Array.isArray(withTag.contactIds)
      ? withTag.contactIds
      : (withTag.contactId ? [withTag.contactId] : []);
    // Drop the retired contactId key; contactIds is the v2 shape.
    const rest = { ...withTag };
    delete rest.contactId;
    return {
      ...rest,
      contactIds,
      archivedAt: withTag.archivedAt !== undefined ? withTag.archivedAt : null,
    };
  });

  const oldSettings = state.settings || {};
  const userName = oldSettings.userName || truncate8(displayNameFor(oldSettings.currentUser));
  const restSettings = { ...oldSettings };
  delete restSettings.currentUser;

  return {
    ...state,
    app: "throughline",
    schemaVersion: 2,
    settings: {
      ...restSettings,
      userName,
      schemaVersion: 2,
    },
    contacts,
    activities,
    sequences: [],
    weeklyThree: [],
  };
}

/** True when a parsed store or backup file needs the 1 -> 2 upgrade. */
export function needsMigration(parsed) {
  if (!parsed) return false;
  if (parsed.schemaVersion !== 2) return true;
  if (!parsed.settings || parsed.settings.schemaVersion !== 2) return true;
  return false;
}
