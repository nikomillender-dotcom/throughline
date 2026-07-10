// The Monday triage digest (backend-spec.md section 9 item 2): the reliable
// external "open the app" trigger a frontend-only build could never send.
// PII-minimized (org, contact first name as given, and the derived
// nextActionText only, never notes/promise/email) and dash-free per the
// project's hard writing rule.
//
// Delivery transport: no real email/push provider credentials exist in this
// environment, and backend-spec.md is silent on which provider to use, so
// per the "flag rather than silently add a dependency" instruction this
// ships with a ConsoleTransport (logs the digest and records it in
// digest_log for idempotency and audit) behind a small Transport interface.
// Swapping in a real provider (SES, SendGrid, web push) is a one-file change
// in this module; it needs real credentials the Manager/Miriel would supply,
// not a library choice Hubert should make unilaterally.
import * as contactsRepo from "../db/contactsRepo.js";
import * as usersRepo from "../db/usersRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as digestRepo from "../db/digestRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import { BYDAY_TO_JS_DOW } from "../lib/dateUtil.js";

const CHICAGO_TZ = "America/Chicago";

/** Current date/time components in America/Chicago, independent of host machine timezone. */
export function chicagoNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CHICAGO_TZ,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const weekdayShort = get("weekday"); // "Mon", "Tue", ...
  const hh = get("hour").padStart(2, "0");
  const mm = get("minute").padStart(2, "0");
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const BYDAY_FROM_SHORT = { Mon: "MO", Tue: "TU", Wed: "WE", Thu: "TH", Fri: "FR", Sat: "SA", Sun: "SU" };
  return {
    byday: BYDAY_FROM_SHORT[weekdayShort],
    hhmm: `${hh}:${mm}`,
    dateStr: `${year}-${month}-${day}`,
  };
}

export function buildDigest(assigneeName, dueContacts) {
  const subject =
    dueContacts.length === 0
      ? "Your Throughline check in: nothing due today"
      : `Your Throughline triage: ${dueContacts.length} follow up${dueContacts.length === 1 ? "" : "s"} due`;
  const lines = [];
  lines.push(`Good morning, ${assigneeName === "niko" ? "Niko" : "Lokeya"}.`);
  lines.push("");
  if (dueContacts.length === 0) {
    lines.push("Nothing is due for triage today. Open Throughline any time to get ahead of next week.");
  } else {
    lines.push("Today's triage queue:");
    dueContacts.forEach((c, i) => {
      const who = c.contactName ? `${c.org} (${c.contactName})` : c.org;
      const action = c.nextActionText || "Follow up.";
      lines.push(`${i + 1}. ${who}: ${action}`);
    });
  }
  lines.push("");
  lines.push("Open Throughline to log or snooze each one.");
  return { subject, body: lines.join("\n") };
}

export class ConsoleTransport {
  constructor() {
    this.sent = []; // test/inspection hook: [{ userId, subject, body, at }]
  }
  async send({ userId, subject, body }) {
    const at = new Date().toISOString();
    console.log(`[digest] to user ${userId}: ${subject}`);
    this.sent.push({ userId, subject, body, at });
  }
}

/**
 * Runs one scheduler tick: for every user in every workspace, if `now`
 * (converted to America/Chicago) matches that workspace's reviewDay/
 * alarmTime AND today's digest has not already gone out, build and send it.
 * Idempotent per (user, calendar date) via digest_log.
 */
export async function checkAndSendDigests(db, transport, now = new Date()) {
  const { byday, hhmm, dateStr } = chicagoNow(now);
  const workspaces = db.prepare("SELECT id FROM workspaces").all();
  const results = [];
  for (const ws of workspaces) {
    const settings = settingsRepo.get(db, ws.id);
    if (!settings) continue;
    if (settings.reviewDay !== byday || settings.alarmTime !== hhmm) continue;
    const users = usersRepo.listUsersInWorkspace(db, ws.id);
    for (const user of users) {
      if (digestRepo.alreadySentToday(db, user.id, dateStr)) continue;
      const due = contactsRepo.list(db, ws.id, { status: "active", assignee: user.assignee, dueOnOrBefore: dateStr });
      const { subject, body } = buildDigest(user.assignee, due);
      await transport.send({ userId: user.id, subject, body });
      digestRepo.markSent(db, user.id, dateStr, new Date().toISOString());
      auditRepo.record(db, { workspaceId: ws.id, userId: null, action: "digest.sent", targetType: "user", targetId: user.id, meta: { dueCount: due.length } });
      results.push({ userId: user.id, subject });
    }
  }
  return results;
}

export function startScheduler(db, transport, intervalMs = 60_000) {
  const timer = setInterval(() => {
    checkAndSendDigests(db, transport).catch((err) => console.error("[digest] scheduler tick failed", err));
  }, intervalMs);
  timer.unref?.(); // never keep the process alive just for this
  return () => clearInterval(timer);
}
