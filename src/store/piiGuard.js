// The never-student-PII guard (frontend-spec.md section 10, Fix 6).
// Soft heuristic ONLY, and it scans user freehand INPUT values, never the
// app's own copy or labels (Fix 6 scope rule). Never blocks a save.

const KEYWORDS = ["student", "client", "age", "disability", "iep", "minor"];

// A loose first-name-plus-capitalized-token pattern, e.g. "Jamie R" or
// "Jamie is a sophomore". Intentionally broad and intentionally soft: false
// positives are fine, this never blocks a save.
const NAME_PATTERN = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]*\b/;

/**
 * @param {string} value freehand field text
 * @returns {boolean} true if the value looks like it might describe an individual student
 */
export function looksLikeStudentPII(value) {
  if (!value || typeof value !== "string") return false;
  const lower = value.toLowerCase();
  if (KEYWORDS.some((kw) => lower.includes(kw))) return true;
  if (NAME_PATTERN.test(value)) return true;
  return false;
}
