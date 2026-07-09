// The never-student-PII guard, server side (backend-spec.md section 10, Fix 6).
// Soft heuristic ONLY: never blocks a write, just logs a soft flag to the
// audit log so a human can spot-check. Scans user freehand INPUT values only
// (promise, notes), never app copy or labels (Fix 6 scope rule), matching the
// front end's client-side guard exactly.

const KEYWORDS = ["student", "client", "age", "disability", "iep", "minor"];
const NAME_PATTERN = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]*\b/;

export function looksLikeStudentPII(value) {
  if (!value || typeof value !== "string") return false;
  const lower = value.toLowerCase();
  if (KEYWORDS.some((kw) => lower.includes(kw))) return true;
  if (NAME_PATTERN.test(value)) return true;
  return false;
}

/** Scan the freehand fields of a Contact/Activity write and return field names that soft-flagged. */
export function scanRecordForPII(record, fields) {
  const flagged = [];
  for (const f of fields) {
    if (looksLikeStudentPII(record[f])) flagged.push(f);
  }
  return flagged;
}
