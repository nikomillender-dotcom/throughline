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

export const ASSIGNEE_LABELS = {
  niko: "Niko",
  lokeya: "Lokeya",
};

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
