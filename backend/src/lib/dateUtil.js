// The ONE date utility, server side. Parity copy of src/store/dateUtil.js
// (frontend). Dates are stored as date-only "YYYY-MM-DD" strings and are
// always compared or built in LOCAL time per INV-3. Never do
// `new Date("YYYY-MM-DD")` anywhere else in this service; that parses as UTC
// midnight. The server's "local time" is the fixed America/Chicago timezone
// (Settings.timezone is fixed per the contract), so the process should run
// with TZ=America/Chicago (see src/config.js) for these functions to mean
// what the contract says they mean.

function splitYMD(s) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

export function parseLocalDate(s) {
  const { y, m, d } = splitYMD(s);
  return new Date(y, m - 1, d);
}

export function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function todayStr() {
  return formatLocalDate(new Date());
}

export function addDays(dateStr, n) {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + n);
  return formatLocalDate(d);
}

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

export const BYDAY_TO_JS_DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** Next date on or after `fromStr` (local) whose local weekday matches the BYDAY code (Fix A5). */
export function nextDateForWeekday(byday, fromStr = todayStr()) {
  const targetDow = BYDAY_TO_JS_DOW[byday];
  const cursorDow = parseLocalDate(fromStr).getDay();
  const offset = (targetDow - cursorDow + 7) % 7;
  return addDays(fromStr, offset);
}

export function nowISO() {
  return new Date().toISOString();
}
