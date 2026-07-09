// The ONE date utility (frontend-spec.md section 6.3).
// Dates are stored as date-only "YYYY-MM-DD" strings and are always compared
// or built in LOCAL time. Never do `new Date("YYYY-MM-DD")` anywhere else in
// this app; that parses as UTC midnight and lands events a day early in any
// zone west of UTC (America/Chicago included). Every other module imports
// from here instead of touching the Date constructor directly.

/** @param {string} s "YYYY-MM-DD" @returns {{y:number,m:number,d:number}} */
function splitYMD(s) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

/** Build a local-time Date object at midnight from a "YYYY-MM-DD" string. */
export function parseLocalDate(s) {
  const { y, m, d } = splitYMD(s);
  return new Date(y, m - 1, d);
}

/** Format a local-time Date object back to "YYYY-MM-DD". */
export function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Today, local time, as "YYYY-MM-DD". */
export function todayStr() {
  return formatLocalDate(new Date());
}

/** Add N days (may be negative) to a "YYYY-MM-DD" string, local time. Returns "YYYY-MM-DD". */
export function addDays(dateStr, n) {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + n);
  return formatLocalDate(d);
}

/** String comparison is safe and correct for "YYYY-MM-DD" (lexicographic == chronological). */
export function compareDateStrings(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function isBefore(a, b) {
  return compareDateStrings(a, b) < 0;
}
export function isOnOrBefore(a, b) {
  return compareDateStrings(a, b) <= 0;
}

/** Whole-day difference (b - a) in days, local time, using date-only strings. */
export function daysBetween(aStr, bStr) {
  const a = parseLocalDate(aStr);
  const b = parseLocalDate(bStr);
  const msPerDay = 24 * 60 * 60 * 1000;
  // Normalize both to local midnight (already are) so DST does not skew the count.
  return Math.round((b.getTime() - a.getTime()) / msPerDay);
}

const WEEKDAY_LABELS = [
  "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
];
const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Human display, e.g. "July 20" or with weekday "Saturday July 12". */
export function formatDisplayDate(dateStr, opts = {}) {
  const { y, m, d } = splitYMD(dateStr);
  const date = new Date(y, m - 1, d);
  const month = MONTH_LABELS[date.getMonth()];
  const day = date.getDate();
  if (opts.withWeekday) {
    const weekday = WEEKDAY_LABELS[date.getDay()];
    return `${weekday} ${month} ${day}`;
  }
  return `${month} ${day}`;
}

/**
 * Relative-days phrasing for the quick-capture preview, e.g. "in 3 days", "today", "tomorrow".
 */
export function formatRelativeDays(n) {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return `in ${n} days`;
}

/**
 * RFC 5545 BYDAY code -> JavaScript getDay() number (Fix A5's ONE mapping site).
 * SU=0 MO=1 TU=2 WE=3 TH=4 FR=5 SA=6
 */
export const BYDAY_TO_JS_DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/**
 * Next date on or after today (local) whose local weekday matches the given
 * RFC 5545 BYDAY code. Used to compute the weekly reminder's DTSTART so the
 * first occurrence never lands up to six days late (Fix 5).
 */
export function nextDateForWeekday(byday, fromStr = todayStr()) {
  const targetDow = BYDAY_TO_JS_DOW[byday];
  let cursor = fromStr;
  const cursorDow = parseLocalDate(cursor).getDay();
  const offset = (targetDow - cursorDow + 7) % 7;
  return addDays(cursor, offset);
}
