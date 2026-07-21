// Enum closed-sets and invariant checks (frontend-spec.md section 16, INV-1..7).
// Used by the adapter on every save AND on every import record. Never accept
// an unknown enum value; route it to needsFix instead (INV-7).

// ValidationError lives here (not in the adapter) so UI code can catch it
// without importing the concrete LocalStorageDataStore. When the HTTP adapter
// lands, it throws the same class from the same shared module.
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
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
// v2.1 NEW: per-interaction promise state (contract PromiseStatus, INV-9:
// "none" iff promise === "").
export const PROMISE_STATUSES = ["none", "open", "kept", "cleared"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateStr(s) {
  return typeof s === "string" && DATE_RE.test(s);
}

/**
 * Validate a Contact-shaped object against the closed enums and INV-1/2/7.
 * Returns an array of human-readable problems; empty array means valid.
 */
export function validateContact(c) {
  const problems = [];
  if (!c || typeof c !== "object") return ["not an object"];
  if (typeof c.org !== "string" || c.org.length < 1 || c.org.length > 120) {
    problems.push("org must be 1 to 120 characters");
  }
  // v2: jobTitle, 0..80, optional.
  if (c.jobTitle != null && (typeof c.jobTitle !== "string" || c.jobTitle.length > 80)) {
    problems.push("job title must be 80 characters or fewer");
  }
  // v2: eventTag, 0..80, optional.
  if (c.eventTag != null && (typeof c.eventTag !== "string" || c.eventTag.length > 80)) {
    problems.push("event tag must be 80 characters or fewer");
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
  return problems;
}

/**
 * v2.1 (contract INV-9): promiseStatus !== "none" IFF promise !== "". This is
 * the repair-or-reject rule from frontend-spec-v2.1.md section 13: an empty
 * promise ALWAYS forces status "none" and date null; never accept a
 * status/text pair that disagrees. Applied at the write boundary (below) so
 * no caller can mint an inconsistent record even if the UI has a bug.
 * @returns {{promise:string, promiseDueDate:string|null, promiseStatus:string}}
 */
export function coercePromiseFields(promise, promiseDueDate, promiseStatus) {
  const text = typeof promise === "string" ? promise : "";
  if (text === "") {
    return { promise: "", promiseDueDate: null, promiseStatus: "none" };
  }
  const status = PROMISE_STATUSES.includes(promiseStatus) ? promiseStatus : "open";
  const finalStatus = status === "none" ? "open" : status; // non-empty text can never sit at "none"
  return { promise: text, promiseDueDate: promiseDueDate || null, promiseStatus: finalStatus };
}

export function validateActivity(a) {
  const problems = [];
  if (!a || typeof a !== "object") return ["not an object"];
  if (typeof a.title !== "string" || a.title.length < 1 || a.title.length > 120) {
    problems.push("title must be 1 to 120 characters");
  }
  if (!isValidDateStr(a.date)) problems.push("date must be YYYY-MM-DD");
  if (!PRONGS.includes(a.prong)) problems.push(`prong must be one of ${PRONGS.join(", ")}`);
  // v2: contactIds replaces contactId. May be empty (a broad, unattached activity).
  if (!Array.isArray(a.contactIds) || a.contactIds.some((id) => typeof id !== "string")) {
    problems.push("contactIds must be an array of partner ids");
  }
  // v2: eventTag, 0..80, optional.
  if (a.eventTag != null && (typeof a.eventTag !== "string" || a.eventTag.length > 80)) {
    problems.push("event tag must be 80 characters or fewer");
  }
  // v2: archivedAt, null or an ISO datetime string.
  if (a.archivedAt != null && typeof a.archivedAt !== "string") {
    problems.push("archivedAt must be null or an ISO datetime string");
  }
  const status = a.status || "completed";
  if (!ACTIVITY_STATUSES.includes(status)) problems.push(`status must be one of ${ACTIVITY_STATUSES.join(", ")}`);
  if (!ACTIVITY_SOURCES.includes(a.source)) problems.push(`source must be one of ${ACTIVITY_SOURCES.join(", ")}`);
  if (!ASSIGNEES.includes(a.assignee)) problems.push(`assignee must be one of ${ASSIGNEES.join(", ")}`);
  if (typeof a.preEts !== "boolean") problems.push("preEts must be true or false");
  // v2.1 NEW: promise (0..280), promiseDueDate (date or null), promiseStatus (closed set, INV-9).
  const promise = typeof a.promise === "string" ? a.promise : "";
  if (typeof a.promise !== "string" || a.promise.length > 280) {
    problems.push("promise must be 280 characters or fewer");
  }
  if (a.promiseDueDate != null && a.promiseDueDate !== "" && !isValidDateStr(a.promiseDueDate)) {
    problems.push("promiseDueDate must be YYYY-MM-DD or null");
  }
  if (!PROMISE_STATUSES.includes(a.promiseStatus)) {
    problems.push(`promiseStatus must be one of ${PROMISE_STATUSES.join(", ")}`);
  } else {
    // INV-9: promiseStatus !== "none" IFF promise !== "". Reject rather than
    // silently repair here (the write boundary in the adapter is the one
    // place allowed to auto-coerce via coercePromiseFields; a record that
    // reaches this validator already inconsistent is a bug upstream).
    const hasText = promise !== "";
    const hasStatus = a.promiseStatus !== "none";
    if (hasText !== hasStatus) {
      problems.push("promiseStatus must be \"none\" if and only if promise is empty (INV-9)");
    }
  }
  return problems;
}

/**
 * v2: settings.userName is free text, 1..8 characters counted by CODE POINTS
 * (contract INV-8). Use [...s].length, never s.length (which counts UTF-16
 * units and would slice a compound emoji wrong, WATCH 9 in the pre-flag).
 */
export function isValidUserName(s) {
  if (typeof s !== "string") return false;
  const len = [...s].length;
  return len >= 1 && len <= 8;
}

export function defaultCadenceDefaults() {
  return { new: 3, warming: 7, established: 21, dormant: 42 };
}

export function defaultSettings() {
  return {
    schemaVersion: 4, // v3 (contract.v3.js: StoreFile.schemaVersion 3 -> 4)
    // v2: userName replaces currentUser (Assignee -> free text, 1..8 code points).
    userName: "You",
    lastBackupAt: null,
    lastSyncAt: null,
    cadenceDefaults: defaultCadenceDefaults(),
    alarmTime: "09:00",
    timezone: "America/Chicago",
    onboardedAt: null,
    reviewDay: "MO",
  };
}

export function emptyContactDraft(overrides = {}) {
  return {
    id: undefined,
    org: "",
    contactName: "",
    jobTitle: "", // v2 NEW
    email: "",
    phone: "",
    prong: "community",
    stage: "new",
    eventTag: "", // v2 NEW
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: "",
    nextActionText: "",
    assignee: "niko", // v2: dormant, never shown, always stamped "niko" on new records.
    notes: "",
    status: "active",
    archivedReason: "",
    archivedAt: null,
    sequenceId: null,
    sequenceStep: null,
    cadenceOverrideDays: null,
    icsSequence: 0,
    calendarDirty: false,
    ...overrides,
  };
}

// ---- v3 (contract.v3.js): ThroughlineEvent ----
// Reuses PRONGS (unchanged enum, now multi-valued on events).
export const EVENT_ATTACHMENT_MIME_ALLOWLIST = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const EVENT_ATTACHMENT_MAX_BYTES = 10485760; // 10 MB, F12
export const EVENT_ATTACHMENT_MAX_COUNT = 10; // per event, F12 UX guardrail

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeStr(s) {
  return typeof s === "string" && TIME_RE.test(s);
}

/**
 * Validate a ThroughlineEvent-shaped object against the v3 contract closed
 * enums and INV-4/5/10/11. Returns an array of human-readable problems;
 * empty array means valid. Mirrors validateContact/validateActivity's shape
 * so callers can handle both the same way.
 */
export function validateEvent(e) {
  const problems = [];
  if (!e || typeof e !== "object") return ["not an object"];
  if (typeof e.name !== "string" || e.name.length < 1 || e.name.length > 120) {
    problems.push("event name must be 1 to 120 characters");
  }
  if (!isValidDateStr(e.eventDate)) problems.push("event date must be YYYY-MM-DD");
  if (e.eventTime != null && e.eventTime !== "" && !isValidTimeStr(e.eventTime)) {
    problems.push("event time must be HH:MM (24-hour) or empty");
  }
  if (!Array.isArray(e.prongs) || e.prongs.length < 1 || e.prongs.length > 3) {
    problems.push("choose 1 to 3 prongs for this event");
  } else if (e.prongs.some((p) => !PRONGS.includes(p))) {
    problems.push(`each prong must be one of ${PRONGS.join(", ")}`);
  }
  if (!Array.isArray(e.includedPartnerIds) || e.includedPartnerIds.some((id) => typeof id !== "string")) {
    problems.push("includedPartnerIds must be an array of partner ids");
  }
  if (!Array.isArray(e.attendeePartnerIds) || e.attendeePartnerIds.some((id) => typeof id !== "string")) {
    problems.push("attendeePartnerIds must be an array of partner ids");
  }
  if (typeof e.attendeeNames !== "string") problems.push("attendeeNames must be text");
  if (!Array.isArray(e.reminderLeadsMinutes) || e.reminderLeadsMinutes.some((n) => typeof n !== "number" || n < 0)) {
    problems.push("reminderLeadsMinutes must be an array of non-negative numbers");
  }
  if (e.attendedCount != null && (typeof e.attendedCount !== "number" || e.attendedCount < 0)) {
    problems.push("people attended must be zero or more");
  }
  if (e.youngAdultCount != null && (typeof e.youngAdultCount !== "number" || e.youngAdultCount < 0)) {
    problems.push("young adults attended must be zero or more");
  }
  // INV-10: when BOTH are set, youngAdultCount <= attendedCount.
  if (e.attendedCount != null && e.youngAdultCount != null && e.youngAdultCount > e.attendedCount) {
    problems.push("young adults attended cannot be more than the total who attended");
  }
  if (typeof e.notes !== "string") problems.push("notes must be text");
  return problems;
}

export function emptyEventDraft(overrides = {}) {
  return {
    id: undefined,
    name: "",
    eventDate: "",
    eventTime: null,
    prongs: [],
    includedPartnerIds: [],
    attendeePartnerIds: [],
    attendeeNames: "",
    reminderLeadsMinutes: [],
    attendedCount: null,
    youngAdultCount: null,
    notes: "",
    ...overrides,
  };
}

export function emptyActivityDraft(overrides = {}) {
  return {
    id: undefined,
    contactIds: [], // v2 CHANGED: was contactId (string|null)
    date: "",
    title: "",
    prong: "community",
    eventTag: "", // v2 NEW
    deliverableCode: null,
    preEts: false,
    status: "completed",
    partnerTypes: [],
    reportParagraph: "",
    pasteTarget: "",
    quarterKey: "",
    assignee: "niko",
    source: "manual",
    notes: "",
    promise: "", // v2.1 NEW
    promiseDueDate: null, // v2.1 NEW
    promiseStatus: "none", // v2.1 NEW
    archivedAt: null, // v2 NEW
    ...overrides,
  };
}
