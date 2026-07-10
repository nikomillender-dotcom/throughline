// Display name lives in ONE constant (frontend-spec.md section 0). The schema
// `app` field stays the literal "throughline" always; only this changes if
// Niko ever renames the product.
export const APP_NAME = "Throughline";
export const APP_TAGLINE = "The next single thing, every time.";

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
