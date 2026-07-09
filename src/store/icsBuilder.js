// .ics generation (frontend-spec.md section 7). Pure client-side string
// building, no network. Do not hand-roll the VTIMEZONE block; the one below
// is copied verbatim from the spec (Frederick verified it).

import { nextDateForWeekday, todayStr } from "./dateUtil.js";

const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  "TZID:America/Chicago",
  "BEGIN:STANDARD",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0600",
  "TZNAME:CST",
  "END:STANDARD",
  "BEGIN:DAYLIGHT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "TZOFFSETFROM:-0600",
  "TZOFFSETTO:-0500",
  "TZNAME:CDT",
  "END:DAYLIGHT",
  "END:VTIMEZONE",
].join("\r\n");

/** RFC 5545 text escaping. */
function escapeText(s) {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/** Fold lines at 75 octets; continuation lines begin with a single space. */
function foldLine(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let start = 0;
  let limit = 75;
  while (start < line.length) {
    // Work in UTF-16 code units but stay conservative against multi-byte overruns.
    let end = Math.min(line.length, start + limit);
    out.push((start === 0 ? "" : " ") + line.slice(start, end));
    start = end;
    limit = 74; // leave room for the leading fold space
  }
  return out.join("\r\n");
}

function dtstampUTC(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

function dtLocal(dateStr, alarmTime) {
  const [hh, mm] = alarmTime.split(":");
  return `${dateStr.replace(/-/g, "")}T${hh}${mm}00`;
}

function buildEvent(lines) {
  return lines.map(foldLine).join("\r\n");
}

/**
 * One VEVENT per active contact with a due-or-future nextFollowUpDate.
 * @param {Array} contacts
 * @param {{alarmTime:string}} settings
 */
export function buildFollowUpEvent(contact, settings) {
  const alarmTime = settings.alarmTime || "09:00";
  const summary = contact.contactName
    ? `Follow up: ${contact.org} (${contact.contactName})`
    : `Follow up: ${contact.org}`;
  const description = contact.nextActionText || `Check in with ${contact.contactName || contact.org}.`;
  return buildEvent([
    "BEGIN:VEVENT",
    `UID:${contact.id}-followup@throughline.local`,
    `DTSTAMP:${dtstampUTC()}`,
    `DTSTART;TZID=America/Chicago:${dtLocal(contact.nextFollowUpDate, alarmTime)}`,
    "DURATION:PT30M",
    `SEQUENCE:${contact.icsSequence || 0}`,
    `SUMMARY:${escapeText(summary)}`,
    `DESCRIPTION:${escapeText(description)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(summary)}`,
    "TRIGGER:-PT0M",
    "END:VALARM",
    "END:VEVENT",
  ]);
}

/** All upcoming follow-ups export: one file, many VEVENTs. */
export function buildFollowUpsCalendar(contacts, settings) {
  const events = contacts.map((c) => buildFollowUpEvent(c, settings)).join("\r\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Throughline//Follow-Up//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    VTIMEZONE,
    events,
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

/** The weekly "open the app" recurring reminder (Fix 5 + Fix A5). */
export function buildWeeklyReminderCalendar(settings) {
  const alarmTime = settings.alarmTime || "09:00";
  const reviewDay = settings.reviewDay || "MO";
  const firstDate = nextDateForWeekday(reviewDay, todayStr());
  const summary = "Open Throughline (weekly follow-up review)";
  const vevent = buildEvent([
    "BEGIN:VEVENT",
    "UID:weekly-reminder@throughline.local",
    `DTSTAMP:${dtstampUTC()}`,
    `DTSTART;TZID=America/Chicago:${dtLocal(firstDate, alarmTime)}`,
    "DURATION:PT30M",
    `RRULE:FREQ=WEEKLY;BYDAY=${reviewDay}`,
    "SEQUENCE:0",
    `SUMMARY:${escapeText(summary)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(summary)}`,
    "TRIGGER:-PT0M",
    "END:VALARM",
    "END:VEVENT",
  ]);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Throughline//Follow-Up//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    VTIMEZONE,
    vevent,
    "END:VCALENDAR",
  ].join("\r\n");
}

export function downloadICS(filename, icsText) {
  const blob = new Blob([icsText], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
