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

export function validateActivity(a) {
  const problems = [];
  if (!a || typeof a !== "object") return ["not an object"];
  if (typeof a.title !== "string" || a.title.length < 1 || a.title.length > 120) {
    problems.push("title must be 1 to 120 characters");
  }
  if (!isValidDateStr(a.date)) problems.push("date must be YYYY-MM-DD");
  if (!PRONGS.includes(a.prong)) problems.push(`prong must be one of ${PRONGS.join(", ")}`);
  const status = a.status || "completed";
  if (!ACTIVITY_STATUSES.includes(status)) problems.push(`status must be one of ${ACTIVITY_STATUSES.join(", ")}`);
  if (!ACTIVITY_SOURCES.includes(a.source)) problems.push(`source must be one of ${ACTIVITY_SOURCES.join(", ")}`);
  if (!ASSIGNEES.includes(a.assignee)) problems.push(`assignee must be one of ${ASSIGNEES.join(", ")}`);
  if (typeof a.preEts !== "boolean") problems.push("preEts must be true or false");
  return problems;
}

export function defaultCadenceDefaults() {
  return { new: 3, warming: 7, established: 21, dormant: 42 };
}

export function defaultSettings() {
  return {
    schemaVersion: 1,
    currentUser: "niko",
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
    email: "",
    phone: "",
    prong: "community",
    stage: "new",
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: "",
    nextActionText: "",
    assignee: "niko",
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

export function emptyActivityDraft(overrides = {}) {
  return {
    id: undefined,
    contactId: null,
    date: "",
    title: "",
    prong: "community",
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
    ...overrides,
  };
}
