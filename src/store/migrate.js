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

/**
 * True when a parsed store or backup file needs the 1 -> 2 upgrade.
 *
 * v2.1 FIX: this used to check `schemaVersion !== 2` (an exact-equality
 * gate), which was safe while v2 was the terminal schema, but became a real
 * bug the moment v3 existed: an already-migrated v3 store has
 * schemaVersion 3, which is "!== 2" FOREVER, so the old check would return
 * true on every single boot forever after the v2.1 upgrade, re-triggering
 * the "one-time" premigration snapshot write on every load AND (worse)
 * calling migrate1to2 on an already-v3 store, which would forcibly reset
 * schemaVersion back down to 2 (migrate1to2 always stamps schemaVersion:2)
 * and re-run the whole 1->2 transform on v3-shaped data. Fixed to a
 * THRESHOLD check (< 2), matching the contract's own "idempotency key is
 * the integer schemaVersion" rule (section 13): only genuinely-below-2
 * stores (v1, or malformed/missing) need this step; v2, v3, and anything
 * higher do not.
 */
export function needsMigration(parsed) {
  if (!parsed) return false;
  const v = typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 0;
  const sv = parsed.settings && typeof parsed.settings.schemaVersion === "number" ? parsed.settings.schemaVersion : 0;
  return v < 2 || sv < 2;
}

// ============================================================
// v2.1: schemaVersion 2 -> 3 (frontend-spec-v2.1.md section 13).
// Promises move from a single contact.promise field onto the ACTIVITY that
// made them. This migration carries every existing open contact.promise
// over onto an activity, losslessly, then reprojects contact.promise from
// the activity set so it reads identically to before (idempotent, lossless).
//
// MUST be byte-identical in LOGIC to the backend's migrate2to3 (Frederick
// S4): the "most-recent NON-archived promiseStatus==='none' attached
// activity" selection (sort by date desc, then lastModified desc), the
// projection tie-break (promiseDueDate ASC NULLS LAST, date DESC), and the
// synthetic carry-over activity's field values, all pinned exactly as below.
// ============================================================

const PROMISE_CARRYOVER_TITLE = "Open promise (carried over)";

/**
 * True when a parsed store or backup file needs the 2 -> 3 upgrade.
 * THRESHOLD check (< 3), same fix rationale as needsMigration above: an
 * exact-equality check would break again the moment a hypothetical v4
 * schema exists, for the identical reason. Today v3 is terminal so this
 * differs from an exact-equality check only in that defensive future-proofing.
 */
export function needsMigration2to3(parsed) {
  if (!parsed) return false;
  const v = typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 0;
  const sv = parsed.settings && typeof parsed.settings.schemaVersion === "number" ? parsed.settings.schemaVersion : 0;
  return v < 3 || sv < 3;
}

/**
 * The S4-pinned "most recent non-archived promiseStatus==='none' activity
 * attached to this contact" selector: sort by date desc, then lastModified
 * desc; return the first, or null. Shared by migrate2to3 below; the backend
 * mirrors this exact comparator field-for-field.
 */
function mostRecentOpenSlot(activities, contactId) {
  const candidates = activities.filter(
    (a) =>
      Array.isArray(a.contactIds) &&
      a.contactIds.includes(contactId) &&
      !a.archivedAt &&
      (a.promiseStatus === "none" || a.promiseStatus == null)
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1; // date desc
    const am = a.lastModified || "";
    const bm = b.lastModified || "";
    if (am !== bm) return am < bm ? 1 : -1; // lastModified desc
    return 0;
  });
  return candidates[0];
}

/**
 * The S4-pinned projection: the soonest-due OPEN, non-archived promise
 * attached to a contact, ties broken by latest activity date (INV-9). NULLS
 * LAST on promiseDueDate. Returns { promise, promiseDueDate } ("" / null
 * when no open promise). Shared here and by the runtime adapter's own
 * recompute (localStorageDataStore.js) so migration and live writes agree.
 */
export function projectPromise(activities, contactId) {
  const open = activities.filter(
    (a) =>
      Array.isArray(a.contactIds) &&
      a.contactIds.includes(contactId) &&
      !a.archivedAt &&
      a.promiseStatus === "open"
  );
  if (open.length === 0) return { promise: "", promiseDueDate: null };
  open.sort((a, b) => {
    const ad = a.promiseDueDate;
    const bd = b.promiseDueDate;
    if (ad == null && bd == null) {
      // tie: latest activity date wins
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    }
    if (ad == null) return 1; // NULLS LAST
    if (bd == null) return -1;
    if (ad !== bd) return ad < bd ? -1 : 1; // soonest-due first
    return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; // tie -> latest date
  });
  const winner = open[0];
  return { promise: winner.promise, promiseDueDate: winner.promiseDueDate ?? null };
}

/**
 * Migrate a v2-shaped store or backup-file object up to v3 (schemaVersion 3,
 * release "v2.1"). Returns a NEW object; never mutates the input. Idempotent
 * via the integer schemaVersion gate PLUS the step-2 "already carried" guard
 * (so calling this twice, or importing an already-migrated file, is safe).
 * ASSUMES the input is already v2-shaped (chain migrate1to2 first).
 */
export function migrate2to3(state) {
  if (!state) return state;
  const already = state.schemaVersion === 3 && state.settings && state.settings.schemaVersion === 3;
  if (already) return state;

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  // Step 1: field defaults on every activity.
  let activities = (state.activities || []).map((a) => ({
    ...a,
    promise: typeof a.promise === "string" ? a.promise : "",
    promiseDueDate: a.promiseDueDate !== undefined ? a.promiseDueDate : null,
    promiseStatus: a.promiseStatus || "none",
  }));

  const contacts = state.contacts || [];

  // Step 2: carry over existing contact promises (lossless).
  for (const contact of contacts) {
    const promiseText = contact.promise;
    if (!promiseText) continue; // nothing to carry

    const alreadyCarried = activities.some(
      (a) =>
        Array.isArray(a.contactIds) &&
        a.contactIds.includes(contact.id) &&
        !a.archivedAt &&
        a.promiseStatus === "open" &&
        a.promise === promiseText
    );
    if (alreadyCarried) continue; // idempotent: nothing more to do for this contact

    const slot = mostRecentOpenSlot(activities, contact.id);
    if (slot) {
      activities = activities.map((a) =>
        a.id === slot.id
          ? { ...a, promise: promiseText, promiseDueDate: contact.promiseDueDate ?? null, promiseStatus: "open" }
          : a
      );
    } else {
      // Synthetic carry-over activity. Field values are S4-pinned and MUST
      // match the backend's migrate2to3 exactly, field for field.
      const synthetic = {
        id: `carryover-${contact.id}`,
        contactIds: [contact.id],
        date: contact.lastContactDate || todayStr,
        title: PROMISE_CARRYOVER_TITLE,
        prong: contact.prong,
        eventTag: "",
        deliverableCode: null,
        preEts: false,
        status: "groundwork",
        partnerTypes: [],
        reportParagraph: "",
        pasteTarget: "",
        quarterKey: "",
        assignee: contact.assignee || "niko",
        source: "manual",
        notes: "",
        promise: promiseText,
        promiseDueDate: contact.promiseDueDate ?? null,
        promiseStatus: "open",
        archivedAt: null,
        createdAt: contact.lastModified || new Date().toISOString(),
        lastModified: contact.lastModified || new Date().toISOString(),
      };
      activities = [...activities, synthetic];
    }
  }

  // Step 3: recompute the projection for every contact from its activities.
  // For carried contacts this reproduces contact.promise/promiseDueDate
  // exactly (lossless). When the reconciled nextFollowUpDate differs from
  // the contact's current one (a dated carried promise pins an earlier
  // date, INV-6), bump icsSequence + set calendarDirty (Frederick S3), so
  // already-subscribed calendars pick up the change instead of going stale.
  const newContacts = contacts.map((contact) => {
    const { promise, promiseDueDate } = projectPromise(activities, contact.id);
    const next = { ...contact, promise, promiseDueDate };
    // INV-6: a promiseDueDate, when set, IS the effective nextFollowUpDate.
    const reconciledDate = promiseDueDate || contact.nextFollowUpDate;
    if (reconciledDate !== contact.nextFollowUpDate) {
      next.nextFollowUpDate = reconciledDate;
      next.icsSequence = (contact.icsSequence || 0) + 1;
      next.calendarDirty = true;
    }
    return next;
  });

  return {
    ...state,
    app: "throughline",
    schemaVersion: 3,
    settings: { ...state.settings, schemaVersion: 3 },
    contacts: newContacts,
    activities,
    sequences: [],
    weeklyThree: [],
  };
}

// ============================================================
// v3 (contract.v3.js): schemaVersion 3 -> 4. Adds an empty `events: []` to
// the store and bumps schemaVersion; touches nothing else. Idempotent via
// the same threshold-gate pattern as needsMigration/needsMigration2to3
// above (the v2.1 build-lesson fix: an exact-equality gate silently breaks
// the moment a schema version it is NOT targeting starts to exist; a
// threshold gate never has that failure mode). MUST be logic-identical to
// the backend's migrate3to4 (integration-overview-v3.md section 5, step 3).
// ============================================================

/**
 * True when a parsed store or backup file needs the 3 -> 4 upgrade.
 * THRESHOLD check (< 4), same rationale as needsMigration/needsMigration2to3.
 */
export function needsMigration3to4(parsed) {
  if (!parsed) return false;
  const v = typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 0;
  const sv = parsed.settings && typeof parsed.settings.schemaVersion === "number" ? parsed.settings.schemaVersion : 0;
  return v < 4 || sv < 4;
}

/**
 * Migrate a v3-shaped (schemaVersion 3, release "v2.1") store or backup-file
 * object up to v4 (release "v3"). Returns a NEW object; never mutates the
 * input. Idempotent via the integer schemaVersion gate. ASSUMES the input is
 * already v3-shaped (chain migrate1to2, then migrate2to3, first).
 */
export function migrate3to4(state) {
  if (!state) return state;
  const already = state.schemaVersion === 4 && state.settings && state.settings.schemaVersion === 4;
  if (already) return state;

  return {
    ...state,
    app: "throughline",
    schemaVersion: 4,
    settings: { ...state.settings, schemaVersion: 4 },
    events: Array.isArray(state.events) ? state.events : [],
  };
}
