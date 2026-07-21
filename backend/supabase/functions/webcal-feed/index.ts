// Throughline v3 webcal feed Edge Function (backend-spec-v3.md section 8,
// SF5, F7). Serves a per-user .ics calendar over a bearer capability token,
// NO session/cookie auth (a webcal:// URL is opened by a calendar client,
// which cannot do a login flow). Two VEVENT namespaces coexist: the legacy
// follow-up feed (UID `{contactId}-followup@throughline.local`, unchanged
// shape/PII-minimization from v1/v2, ported from backend/src/lib/icsFeed.js
// as a deliberate parity copy per this codebase's established convention,
// not a shared import) and the new events feed (UID
// `event-{eventId}@throughline.local`, one VALARM per
// reminder_leads_minutes entry).
//
// SCOPE / HONESTY: no live Supabase project exists, so this has never
// executed against a real Deno runtime or a real request. It is reviewed
// against backend/supabase/functions/_shared/deno-shim.d.ts with `tsc
// --noEmit` (syntax/shape check only, not Deno's real types) and against
// the SQL contract it reads (0001..0005 migrations), both stated honestly
// in the build report as reasoned-not-executed. The SQL-side halves it
// depends on (feed_tokens, feed_sequence_counters, decrypt_pii granted to
// service_role) ARE verified against the local pglite harness.
//
// Requirements enforced, in order, per SF5's exact restatement in
// backend-draft.md section 4:
//   (a) hash the presented token and look it up against feed_tokens.token_hash
//   (b) reject if revoked_at is not null
//   (c) filter every VEVENT strictly to that token's workspace_id
//   (d) plaintext-class fields only; NEVER attendeeNames or notes in the body
// Plus: never log the full presented URL (the token is a bearer secret).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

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

function escapeText(s: unknown): string {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

function foldLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let start = 0;
  let limit = 75;
  while (start < line.length) {
    const end = Math.min(line.length, start + limit);
    out.push((start === 0 ? "" : " ") + line.slice(start, end));
    start = end;
    limit = 74;
  }
  return out.join("\r\n");
}

function buildEvent(lines: string[]): string {
  return lines.map(foldLine).join("\r\n");
}

function dtstampUTC(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

function dtLocalFromDateAndTime(dateStr: string, timeStr: string | null): string {
  const [hh, mm] = (timeStr ?? "09:00").split(":");
  return `${dateStr.replace(/-/g, "")}T${hh}${mm}00`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Fix A4 parity: SEQUENCE must be monotonic per UID, never echo a
 * client-mutable counter that could go backwards across a merge. */
async function nextSequence(
  client: ReturnType<typeof createClient>,
  workspaceId: string,
  uid: string,
  candidate: number,
): Promise<number> {
  const { data } = await client
    .from("feed_sequence_counters")
    .select("max_sequence")
    .eq("workspace_id", workspaceId)
    .eq("uid", uid)
    .maybeSingle();
  const priorMax = data?.max_sequence ?? 0;
  const next = Math.max(priorMax, candidate);
  await client
    .from("feed_sequence_counters")
    .upsert({ workspace_id: workspaceId, uid, max_sequence: next }, { onConflict: "workspace_id,uid" });
  return next;
}

function followUpUid(contactId: string): string {
  return `${contactId}-followup@throughline.local`;
}

function eventUid(eventId: string): string {
  return `event-${eventId}@throughline.local`;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Token travels as the last path segment, `{token}.ics`. Deliberately
  // never logged: no console.log of req.url anywhere in this function.
  const url = new URL(req.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const lastSegment = segments[segments.length - 1] ?? "";
  const presentedToken = lastSegment.endsWith(".ics") ? lastSegment.slice(0, -4) : lastSegment;

  if (!presentedToken) {
    return new Response("Not found.", { status: 404 });
  }

  const client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const tokenHash = await sha256Hex(presentedToken);

  // (a) hash-and-lookup, (b) reject if revoked.
  const { data: tokenRow } = await client
    .from("feed_tokens")
    .select("workspace_id, revoked_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (!tokenRow || tokenRow.revoked_at) {
    // Deliberately the SAME 404 for "no such token" and "revoked": an
    // unguessable-but-distinguishable error would itself be a probe signal
    // (a weaker cousin of F9's username-enumeration reasoning).
    return new Response("Not found.", { status: 404 });
  }
  const workspaceId = tokenRow.workspace_id as string;

  // (c) filter strictly to this token's workspace, via a direct table read
  // (service_role bypasses RLS by platform default, which is why the WHERE
  // clause below is the ENTIRE authorization boundary here, not a courtesy;
  // there is no session/auth.uid() to lean on for a capability-URL feed).
  const { data: settingsRow } = await client
    .from("settings")
    .select("alarm_time")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  const alarmTime = settingsRow?.alarm_time ?? "09:00";

  const { data: contacts } = await client
    .from("contacts")
    .select("id, org, contact_name_enc, next_action_text, next_follow_up_date, ics_sequence")
    .eq("workspace_id", workspaceId)
    .eq("status", "active")
    .not("next_follow_up_date", "is", null);

  const { data: events } = await client
    .from("events")
    .select("id, name, event_date, event_time, reminder_leads_minutes")
    .eq("workspace_id", workspaceId);

  const veventBlocks: string[] = [];

  for (const c of contacts ?? []) {
    // (d) plaintext-class fields only in the BODY. contactName is the one
    // deliberate PII inclusion, unchanged from the v1/v2 feed Frederick
    // already reviewed and accepted for this exact reason (who to follow
    // up with); notes/promise are NEVER read by this query at all, they
    // are not even selected above.
    let contactName = "";
    if (c.contact_name_enc) {
      const { data: decrypted } = await client.rpc("decrypt_pii", { ciphertext: c.contact_name_enc });
      contactName = (decrypted as string) ?? "";
    }
    const summary = contactName ? `Follow up: ${c.org} (${contactName})` : `Follow up: ${c.org}`;
    const description = c.next_action_text || `Check in with ${contactName || c.org}.`;
    const uid = followUpUid(c.id);
    const seq = await nextSequence(client, workspaceId, uid, c.ics_sequence ?? 0);
    veventBlocks.push(
      buildEvent([
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${dtstampUTC()}`,
        `DTSTART;TZID=America/Chicago:${dtLocalFromDateAndTime(c.next_follow_up_date, alarmTime)}`,
        "DURATION:PT30M",
        `SEQUENCE:${seq}`,
        `SUMMARY:${escapeText(summary)}`,
        `DESCRIPTION:${escapeText(description)}`,
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeText(summary)}`,
        "TRIGGER:-PT0M",
        "END:VALARM",
        "END:VEVENT",
      ]),
    );
  }

  for (const e of events ?? []) {
    const uid = eventUid(e.id);
    // Events have no client-mutable sequence counter of their own (unlike
    // contacts.icsSequence); candidate 0 means "publish, bump only if a
    // PRIOR publish of this same UID already went higher" (still monotonic,
    // still Fix-A4-safe, just starting from a fixed floor since events
    // don't carry the same drift risk contacts.icsSequence was built for).
    const seq = await nextSequence(client, workspaceId, uid, 0);
    const alarms: string[] = [];
    for (const minutes of e.reminder_leads_minutes ?? []) {
      alarms.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.name)}`, `TRIGGER:-PT${minutes}M`, "END:VALARM");
    }
    veventBlocks.push(
      buildEvent([
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${dtstampUTC()}`,
        `DTSTART;TZID=America/Chicago:${dtLocalFromDateAndTime(e.event_date, e.event_time)}`,
        "DURATION:PT1H",
        `SEQUENCE:${seq}`,
        `SUMMARY:${escapeText(e.name)}`,
        ...alarms,
        "END:VEVENT",
      ]),
    );
  }

  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Throughline//v3 Feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    VTIMEZONE,
    ...veventBlocks,
    "END:VCALENDAR",
  ].join("\r\n");

  return new Response(calendar, {
    status: 200,
    headers: { "Content-Type": "text/calendar; charset=utf-8" },
  });
});
