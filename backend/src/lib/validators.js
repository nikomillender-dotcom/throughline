// Enum closed-sets and invariant checks (backend-spec.md section 3, 5, 7.3;
// INV-1..7). This is a deliberate PARITY COPY of the front end's
// src/store/validators.js: the backend is a standalone service (per the wing
// charter, Hubert builds and tests against curl and fixtures without ever
// reading frontend-spec.md) and must not import runtime code from Lysithea's
// tree. The enum lists and invariant semantics are the CONTRACT (section 5 of
// backend-spec.md, byte-identical to frontend-spec.md and
// integration-overview.md), so this file's arrays must always match the
// frontend copy exactly. test/parity.test.js diffs the two files at test time
// to catch drift; if it fails, the contract has moved and both copies need
// the same fix (never patched one-sided).
//
// v2 addendum (backend-spec-v2.md, INV-8): jobTitle/eventTag length checks,
// the userName code-point cap, and the contactIds shape check. The v2 enum
// arrays themselves are unchanged (Assignee stays a closed set, dormant but
// still validated), so the parity test's comparisons still hold byte for
// byte.
//
// v2.1 addendum (backend-spec-v2.1.md section 6): PROMISE_STATUSES (the new
// closed set), the activity.promise/promiseDueDate/promiseStatus checks, and
// enforceInv9, the shared repair rule for INV-9 ("an Activity has
// promiseStatus !== 'none' IFF promise !== ''"). Every route that writes an
// activity's promise fields (saveActivity, updateActivityPromise, the
// import/merge path) applies enforceInv9 to the candidate record BEFORE
// calling validateActivity, so validateActivity's own INV-9 check is a
// defense-in-depth safety net that should never actually fire in normal
// operation.

export class ValidationError extends Error {
  constructor(problems) {
    super(problems.join("; "));
    this.name = "ValidationError";
    this.problems = problems;
  }
}

export const PRONGS = ["community", "school", "employer"];
export const STAGES = ["new", "warming", "established", "dormant"];
export const ASSIGNEES = ["niko", "lokeya"];
export const CONTACT_STATUSES = ["active", "archived"];
export const ACTIVITY_STATUSES = ["completed", "groundwork"];
export const ACTIVITY_SOURCES = ["triage", "quick-capture", "manual", "sequence"];
export const PROMISE_STATUSES = ["none", "open", "kept", "cleared"]; // v2.1 NEW
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
export const DELIVERABLE_CODES = [
  "CB-1", "CB-2", "CB-3", "CB-4", "CB-5",
  "PC-1", "PC-2", "PC-3", "PC-4", "PC-5",
  "EE-1", "EE-2", "EE-3", "EE-4", "EE-5",
];
export const PARTNER_TYPES = [
  "vr-counselors", "vr-managers-supervisors", "vr-regional-management",
  "vr-business-relations", "vr-community-outreach",
  "workforce-solutions-staff", "board-business-service", "board-wioa-youth",
  "isds", "escs", "other-community-orgs",
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidDateStr(s) {
  return typeof s === "string" && DATE_RE.test(s);
}

export function isValidUuid(s) {
  return typeof s === "string" && UUID_RE.test(s);
}

/** 0..80 chars, per the v2 jobTitle/eventTag contract (backend-spec-v2.md section 3, 8). */
export function isValidTag80(s) {
  return typeof s === "string" && s.length <= 80;
}

/**
 * INV-8 (v2): settings.userName is 1..8 characters counted by Unicode CODE
 * POINTS, not UTF-16 units, so emoji count correctly (a plain emoji is 1
 * code point; do not use .length, which counts UTF-16 surrogate pairs as 2).
 */
export function isValidUserName(s) {
  if (typeof s !== "string") return false;
  const codePoints = [...s].length;
  return codePoints >= 1 && codePoints <= 8;
}

/** Pure shape check only (v2 INV-8): a well-formed array of UUID v4 strings.
 * Whether each id actually resolves to an existing contact in the workspace
 * requires DB access and is checked by the route handler, not here. */
export function isValidContactIdsShape(ids) {
  return Array.isArray(ids) && ids.every((id) => isValidUuid(id));
}

/**
 * Validate a Contact-shaped object against the closed enums and INV-1/2/7.
 * Returns an array of human-readable problems; empty array means valid.
 * Mirrors the front end's validateContact exactly (same rules, same order of
 * checks is not load-bearing, but the SET of checks is).
 */
export function validateContact(c) {
  const problems = [];
  if (!c || typeof c !== "object") return ["not an object"];
  if (typeof c.org !== "string" || c.org.length < 1 || c.org.length > 120) {
    problems.push("org must be 1 to 120 characters");
  }
  if (typeof c.contactName === "string" && c.contactName.length > 80) {
    problems.push("contactName must be 80 characters or fewer");
  }
  // v2: jobTitle, eventTag are both 0..80, may be "".
  if (c.jobTitle != null && !isValidTag80(c.jobTitle)) {
    problems.push("jobTitle must be 80 characters or fewer");
  }
  if (c.eventTag != null && !isValidTag80(c.eventTag)) {
    problems.push("eventTag must be 80 characters or fewer");
  }
  if (!PRONGS.includes(c.prong)) problems.push(`prong must be one of ${PRONGS.join(", ")}`);
  if (!STAGES.includes(c.stage)) problems.push(`stage must be one of ${STAGES.join(", ")}`);
  if (!ASSIGNEES.includes(c.assignee)) problems.push(`assignee must be one of ${ASSIGNEES.join(", ")}`);
  const status = c.status || "active";
  if (!CONTACT_STATUSES.includes(status)) problems.push(`status must be one of ${CONTACT_STATUSES.join(", ")}`);
  if (status === "active") {
    // INV-1: every active Contact has a non-null, non-empty nextFollowUpDate.
    if (!isValidDateStr(c.nextFollowUpDate)) problems.push("active partner needs a next follow-up date");
  }
  if (status === "archived") {
    // INV-2: status=archived requires a non-empty archivedReason.
    if (!c.archivedReason || String(c.archivedReason).trim() === "") {
      problems.push("archived partner needs an archive reason");
    }
  }
  if (c.lastContactDate != null && c.lastContactDate !== "" && !isValidDateStr(c.lastContactDate)) {
    problems.push("lastContactDate must be YYYY-MM-DD or null");
  }
  if (c.promiseDueDate != null && c.promiseDueDate !== "" && !isValidDateStr(c.promiseDueDate)) {
    problems.push("promiseDueDate must be YYYY-MM-DD or null");
  }
  // INV-4: id, when present (update path), must be a well-formed UUID v4.
  if (c.id != null && !isValidUuid(c.id)) {
    problems.push("id must be a well-formed UUID v4");
  }
  return problems;
}

/**
 * v2.1: validate the three promise fields together, including the INV-9
 * cross-field consistency rule. Absent fields are treated as valid (they
 * default to ""/null/"none" downstream), matching this file's existing
 * eventTag/jobTitle "only validate if present" convention. Shared between
 * validateActivity (embedded, whole-record writes: saveActivity, import
 * merge) and the dedicated PATCH /api/activities/:id/promise endpoint
 * (updateActivityPromise), so the rule has exactly one implementation.
 */
export function validatePromiseTriplet(a) {
  const problems = [];
  if (a.promise != null && (typeof a.promise !== "string" || a.promise.length > 280)) {
    problems.push("promise must be 0 to 280 characters");
  }
  if (a.promiseDueDate != null && a.promiseDueDate !== "" && !isValidDateStr(a.promiseDueDate)) {
    problems.push("promiseDueDate must be YYYY-MM-DD or null");
  }
  const promiseStatus = a.promiseStatus || "none";
  if (!PROMISE_STATUSES.includes(promiseStatus)) {
    problems.push(`promiseStatus must be one of ${PROMISE_STATUSES.join(", ")}`);
  }
  // INV-9: promiseStatus !== "none" IFF promise !== "". Every caller in this
  // build applies enforceInv9 to the candidate record before this runs, so
  // this is a defense-in-depth check, not the primary repair mechanism.
  const hasPromise = typeof a.promise === "string" && a.promise !== "";
  if (hasPromise && promiseStatus === "none") {
    problems.push("promiseStatus must not be none when promise text is present (INV-9)");
  }
  if (!hasPromise && promiseStatus !== "none" && PROMISE_STATUSES.includes(promiseStatus)) {
    problems.push("promiseStatus must be none when promise text is empty (INV-9)");
  }
  return problems;
}

/**
 * v2.1 (S7, section 6): the shared INV-9 repair rule. Emptying the promise
 * text ALWAYS forces promiseStatus="none"/promiseDueDate=null (never
 * rejected: this is the safe, lossless direction). A non-empty promise with
 * no explicit status (or promiseStatus omitted/"none") defaults to "open"
 * rather than silently discarding the typed text. Pure function; callers
 * (routes, merge.js, migrate2to3) apply this to a candidate record BEFORE
 * validating/persisting it.
 */
export function enforceInv9(a) {
  const promise = typeof a.promise === "string" ? a.promise : "";
  if (promise === "") {
    return { ...a, promise: "", promiseStatus: "none", promiseDueDate: null };
  }
  if (!a.promiseStatus || a.promiseStatus === "none") {
    return { ...a, promise, promiseStatus: "open" };
  }
  return { ...a, promise };
}

export function validateActivity(a) {
  const problems = [];
  if (!a || typeof a !== "object") return ["not an object"];
  if (typeof a.title !== "string" || a.title.length < 1 || a.title.length > 120) {
    problems.push("title must be 1 to 120 characters");
  }
  if (!isValidDateStr(a.date)) problems.push("date must be YYYY-MM-DD");
  // v2: eventTag is 0..80, may be "".
  if (a.eventTag != null && !isValidTag80(a.eventTag)) {
    problems.push("eventTag must be 80 characters or fewer");
  }
  // v2 INV-8: contactIds, when present, must be an array of well-formed
  // UUIDs. Whether each one resolves to a real contact in this workspace is
  // checked by the route (requires DB access), not here.
  if (a.contactIds != null && !isValidContactIdsShape(a.contactIds)) {
    problems.push("contactIds must be an array of well-formed UUID v4 strings");
  }
  // v2: archivedAt is null or a valid ISO datetime string.
  if (a.archivedAt != null && Number.isNaN(Date.parse(a.archivedAt))) {
    problems.push("archivedAt must be null or a valid ISO datetime");
  }
  if (!PRONGS.includes(a.prong)) problems.push(`prong must be one of ${PRONGS.join(", ")}`);
  const status = a.status || "completed";
  if (!ACTIVITY_STATUSES.includes(status)) problems.push(`status must be one of ${ACTIVITY_STATUSES.join(", ")}`);
  if (!ACTIVITY_SOURCES.includes(a.source)) problems.push(`source must be one of ${ACTIVITY_SOURCES.join(", ")}`);
  if (!ASSIGNEES.includes(a.assignee)) problems.push(`assignee must be one of ${ASSIGNEES.join(", ")}`);
  if (typeof a.preEts !== "boolean") problems.push("preEts must be true or false");
  if (a.deliverableCode != null && !DELIVERABLE_CODES.includes(a.deliverableCode)) {
    problems.push(`deliverableCode must be one of ${DELIVERABLE_CODES.join(", ")} or null`);
  }
  if (a.partnerTypes != null) {
    if (!Array.isArray(a.partnerTypes)) {
      problems.push("partnerTypes must be an array");
    } else if (a.partnerTypes.some((t) => !PARTNER_TYPES.includes(t))) {
      problems.push(`partnerTypes entries must be one of ${PARTNER_TYPES.join(", ")}`);
    }
  }
  if (a.id != null && !isValidUuid(a.id)) {
    problems.push("id must be a well-formed UUID v4");
  }
  // v2.1: promise/promiseDueDate/promiseStatus + INV-9 (section 6).
  problems.push(...validatePromiseTriplet(a));
  return problems;
}

export function defaultCadenceDefaults() {
  return { new: 3, warming: 7, established: 21, dormant: 42 };
}

export function defaultSettings() {
  return {
    schemaVersion: 3, // v2.1: the promise data model (Activity gains promise/promiseDueDate/promiseStatus).
    userName: "Niko", // v2: free text, 1..8 code points, replaces currentUser (Assignee).
    lastBackupAt: null,
    lastSyncAt: null,
    cadenceDefaults: defaultCadenceDefaults(),
    alarmTime: "09:00",
    timezone: "America/Chicago",
    onboardedAt: null,
    reviewDay: "MO",
  };
}
