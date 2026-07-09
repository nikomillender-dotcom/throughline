// Server-side .ics generation for the webcal feed (backend-spec.md section 9,
// Fix A4). The VTIMEZONE/escaping/folding rules are copied verbatim from the
// front end's src/store/icsBuilder.js (Frederick verified the DST anchor
// dates in frederick-design-check.md); this is a deliberate parity copy, not
// an import, per the backend's standalone-service posture (see
// src/lib/validators.js header for the same rationale). If the VTIMEZONE
// block ever needs to change, it changes in BOTH copies together.
//
// The one deliberate DIFFERENCE from the front end's builder: SEQUENCE here
// is NOT `contact.icsSequence` echoed directly. Fix A4: icsSequence is a
// client-mutable counter that can go backwards across a merge (the winning
// newer-lastModified record carries its own icsSequence, which can be lower
// than a value this feed already published for that UID). Calendar clients
// ignore an UPDATE whose SEQUENCE does not strictly increase, so a real date
// change could silently fail to reach the phone calendar. buildFeedEvent
// instead takes an explicit `sequence` parameter that the caller has already
// computed as monotonic per UID (see services/feedSequence.js).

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

function escapeText(s) {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

function foldLine(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let start = 0;
  let limit = 75;
  while (start < line.length) {
    let end = Math.min(line.length, start + limit);
    out.push((start === 0 ? "" : " ") + line.slice(start, end));
    start = end;
    limit = 74;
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

/** The stable per-follow-up UID, shared with the frontend's icsBuilder.js convention. */
export function followUpUid(contactId) {
  return `${contactId}-followup@throughline.local`;
}

/**
 * One VEVENT per active, dated contact. PII-minimized per section 8.1: only
 * org, contactName, and the derived nextActionText (never notes, promise, or
 * email). `sequence` must already be monotonic per UID (Fix A4); this
 * function does not compute it.
 */
export function buildFeedEvent(contact, settings, sequence) {
  const alarmTime = settings.alarmTime || "09:00";
  const summary = contact.contactName
    ? `Follow up: ${contact.org} (${contact.contactName})`
    : `Follow up: ${contact.org}`;
  const description = contact.nextActionText || `Check in with ${contact.contactName || contact.org}.`;
  return buildEvent([
    "BEGIN:VEVENT",
    `UID:${followUpUid(contact.id)}`,
    `DTSTAMP:${dtstampUTC()}`,
    `DTSTART;TZID=America/Chicago:${dtLocal(contact.nextFollowUpDate, alarmTime)}`,
    "DURATION:PT30M",
    `SEQUENCE:${sequence}`,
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

/**
 * Full per-user webcal feed: one VEVENT per active contact with a
 * nextFollowUpDate. `sequenceFor(contactId, recordSequence)` must return the
 * monotonic-per-UID SEQUENCE to emit (see services/feedSequence.js).
 */
export function buildFeedCalendar(contacts, settings, sequenceFor) {
  const dated = contacts.filter((c) => c.status === "active" && c.nextFollowUpDate);
  const events = dated
    .map((c) => buildFeedEvent(c, settings, sequenceFor(c.id, c.icsSequence || 0)))
    .join("\r\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Throughline//Follow-Up Feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    VTIMEZONE,
    events,
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}
