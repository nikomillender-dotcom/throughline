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
