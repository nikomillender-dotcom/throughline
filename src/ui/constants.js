// Display name lives in ONE constant (frontend-spec.md section 0). The schema
// `app` field stays the literal "throughline" always; only this changes if
// Niko ever renames the product.
export const APP_NAME = "Throughline";
export const APP_TAGLINE = "The next single thing, every time.";

// v3 phone-auth-fix (2026-07-28), friction smoothing: Niko's own words were
// "a bit difficult to create an account and then sign in." signUp.js writes
// the just-chosen username here, right before the sign-out + navigate to
// #/signin?created=1 the vault's continue button already does; signIn.js
// reads it once, prefills the username field, focuses straight to password,
// and clears the key so it can never leak into a LATER, unrelated sign-in
// visit. sessionStorage (not localStorage) on purpose: it dies with the tab,
// so it can never survive to a different device or a much later session,
// matching "no email collection, no persistence beyond the one handoff"
// spirit of the rest of this contract. One constant, shared by both files,
// so the key string can never quietly drift between the writer and the
// reader (the exact class of bug a magic string typo would cause).
export const SIGNUP_PREFILL_USERNAME_KEY = "throughline:v3:justSignedUpUsername";

export const PRONG_META = {
  community: { label: "Community", color: "#B67A00", icon: "prong-community" },
  school: { label: "School", color: "#1D6A8C", icon: "prong-school" },
  employer: { label: "Employer", color: "#6A4C93", icon: "prong-employer" },
};

export const STAGE_LABELS = {
  new: "New",
  warming: "Warming",
  established: "Established",
  dormant: "Dormant",
};

// v2: dormant. Assignee is no longer surfaced anywhere (no picker, no owner
// filter, no N/L mark); kept only as a closed set so v1 data stays valid
// (contract). migrate.js has its own small local display-name map for the
// one-time currentUser -> userName seed; this export is not wired to it.
// Do not build UI on this.
export const ASSIGNEE_LABELS = {
  niko: "Niko",
  lokeya: "Lokeya",
};

// v2 NEW (section 7.1): "groundwork" stays the stored value everywhere;
// this is ONLY a display label map, e.g. in the Log create-form <select>
// and the status chips. Never rename the enum itself.
export const ACTIVITY_STATUS_LABELS = {
  completed: "Completed",
  groundwork: "Planning",
};

export const SORT_OPTIONS = [
  { value: "dueDate", label: "Follow-up date (default)" },
  { value: "az", label: "A to Z" },
  { value: "org", label: "By organization" },
  { value: "event", label: "Event met at" },
  { value: "leastInteracted", label: "Least interacted" },
  { value: "mostInteracted", label: "Most interacted" },
  { value: "mostRecentInteraction", label: "Most recent interaction" },
  { value: "oldestConnection", label: "Oldest connection to newest" },
];

export const WEEKDAY_OPTIONS = [
  { value: "MO", label: "Monday" },
  { value: "TU", label: "Tuesday" },
  { value: "WE", label: "Wednesday" },
  { value: "TH", label: "Thursday" },
  { value: "FR", label: "Friday" },
  { value: "SA", label: "Saturday" },
  { value: "SU", label: "Sunday" },
];

export const DROP_REASONS = [
  "No longer a fit",
  "Wrong contact",
  "Duplicate",
  "Handed off",
];

// ---- v3 (frontend-spec-v3.md section 6.2): reminder presets. "how many
// reminders you want" -> a small control that sets reminderLeadsMinutes from
// PRESETS. Minutes-before-event, matching contract.v3.js's units exactly. ----
export const REMINDER_PRESETS = [
  { value: 0, label: "No reminders", minutes: [] },
  { value: 1, label: "1 day before", minutes: [1440] },
  { value: 2, label: "1 week and 1 day before", minutes: [10080, 1440] },
  { value: 3, label: "1 week, 1 day, and morning of", minutes: [10080, 1440, 0] },
];

/** Maps a stored reminderLeadsMinutes array back to the closest preset value, for display. */
export function reminderPresetFor(minutes) {
  const sorted = [...(minutes || [])].sort((a, b) => b - a);
  const match = REMINDER_PRESETS.find((p) => JSON.stringify([...p.minutes].sort((a, b) => b - a)) === JSON.stringify(sorted));
  return match ? match.value : (sorted.length ? -1 : 0); // -1 = a custom/unrecognized combination
}

// ---- v3 (frontend-spec-v3.md section 5.2): the desktop contextual action
// button reads its label + destination from the current page. Phone never
// uses this (R-A: the spring-up Add menu stays exactly as shipped there). ----
export const CONTEXTUAL_ACTION = {
  today: { label: "Log an interaction", href: "#/interaction/new" },
  partners: { label: "Add a partner", href: "#/partners/new" },
  "partner-card": { label: "Log an interaction", hrefFor: (id) => `#/interaction/new?contactId=${id}` },
  events: { label: "Log an event", href: "#/events/new" },
  log: { label: "Log an activity", href: "#/activity/new" },
};

// ---- v3 (frontend-spec-v3.md section 5): desktop left rail nav ----
export const RAIL_NAV_ITEMS = [
  { route: "today", href: "#/today", label: "Today" },
  { route: "partners", href: "#/partners", label: "Partners" },
  { route: "events", href: "#/events", label: "Events" },
  { route: "log", href: "#/log", label: "Archive" },
  { route: "settings", href: "#/settings", label: "Settings" },
];
