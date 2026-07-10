// Pure, DB-free promise-projection and migration-carryover rules
// (backend-spec-v2.1.md sections 3 and 4). S4 pins three pieces of this
// logic to be BYTE-IDENTICAL across the client's migrate.js
// (frontend-spec-v2.1.md section 13) and this server module: (a) the
// "most-recent non-archived, promiseStatus==='none' activity" selection sort
// used by migrate2to3's carry-over step, (b) the open-promise projection
// tie-break (INV-6/INV-9's "soonest-due open; ties -> latest activity
// date"), and (c) the synthetic carry-over activity's field shape.
// Divergence mints two different records for the same promise and surfaces
// as a phantom merge conflict on real two-user data (the v2 S2 class).
//
// These are pure functions (no DB, no I/O) on purpose: both the live
// DB-backed projection (src/services/promiseProjection.js) and the
// in-memory StoreFile transform (migrate2to3 in src/lib/migrate.js) call
// through these SAME two functions, so there is exactly one implementation
// of each rule on the server side, not two that could drift from each
// other. (The client's own copy is a separate file by the wing's
// standalone-service mandate; test/promiseRules.test.js documents the exact
// contract these functions must match there, and skips the cross-file diff
// until that file exists, same precedent as test/parity.test.js.)

/**
 * (a) migrate2to3 step 2's carry-over target selection: the most-recent
 * non-archived, promiseStatus==='none' activity attached to a contact.
 * Sort: `date` DESC, then `lastModified` DESC. Caller must have already
 * filtered `candidates` to "attached to this contact, archivedAt === null,
 * promiseStatus === 'none'"; this function only sorts and picks the first.
 * Returns null for an empty/absent input (no target: the caller falls back
 * to minting a synthetic carry-over activity).
 */
export function pickMostRecentNonePromiseActivity(candidates) {
  if (!candidates || candidates.length === 0) return null;
  const sorted = [...candidates].sort((x, y) => {
    if (x.date !== y.date) return x.date < y.date ? 1 : -1; // date desc
    const xlm = x.lastModified || "";
    const ylm = y.lastModified || "";
    if (xlm !== ylm) return xlm < ylm ? 1 : -1; // lastModified desc
    return 0;
  });
  return sorted[0];
}

/**
 * (b) the promise projection tie-break (INV-6/INV-9): the SOONEST-due open
 * promise; ties -> the LATEST activity date. `promiseDueDate` ASC with
 * NULLS LAST, then `date` DESC. Caller must have already filtered
 * `candidates` to "attached to this contact, archivedAt === null,
 * promiseStatus === 'open'"; this function only sorts and picks the first.
 * Returns null for an empty/absent input (no open promise: the projection
 * is "" / null).
 */
export function pickOpenPromiseProjection(candidates) {
  if (!candidates || candidates.length === 0) return null;
  const sorted = [...candidates].sort((x, y) => {
    const xd = x.promiseDueDate ?? null;
    const yd = y.promiseDueDate ?? null;
    if (xd == null && yd != null) return 1; // null sorts LAST
    if (xd != null && yd == null) return -1;
    if (xd != null && yd != null && xd !== yd) return xd < yd ? -1 : 1; // ASC
    if (x.date !== y.date) return x.date < y.date ? 1 : -1; // tie -> date desc
    return 0;
  });
  return sorted[0];
}

/**
 * (c) the synthetic carry-over activity, field-for-field per
 * backend-spec-v2.1.md section 4 step 2: minted when a contact has a
 * non-empty (pre-v2.1) `promise` and no eligible non-archived,
 * promiseStatus==='none' activity to attach it to. `deps` is injected
 * (newId/nowISO/quarterKeyFor) so this stays a pure function with no module-
 * level side effects, matching the rest of this file.
 */
export function buildSyntheticCarryOverActivity({ contact, today, newId, nowISO, quarterKeyFor }) {
  const date = contact.lastContactDate || today;
  const now = nowISO();
  return {
    id: newId(),
    contactIds: [contact.id],
    date,
    title: "Open promise (carried over)",
    prong: contact.prong,
    eventTag: "",
    deliverableCode: null,
    preEts: false,
    status: "groundwork",
    partnerTypes: [],
    reportParagraph: "",
    pasteTarget: "",
    quarterKey: quarterKeyFor(date),
    assignee: contact.assignee || "niko",
    source: "manual",
    notes: "",
    promise: contact.promise,
    promiseDueDate: contact.promiseDueDate ?? null,
    promiseStatus: "open",
    archivedAt: null,
    createdAt: now,
    lastModified: now,
  };
}
