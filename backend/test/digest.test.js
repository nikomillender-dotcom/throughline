import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../src/db/connection.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import * as contactsRepo from "../src/db/contactsRepo.js";
import { buildDigest, checkAndSendDigests, ConsoleTransport, chicagoNow } from "../src/services/digest.js";
import { defaultSettings } from "../src/lib/validators.js";
import { newId } from "../src/lib/uuid.js";
import { nowISO } from "../src/lib/dateUtil.js";

test("buildDigest is dash-free and PII-minimized (org, contact, action text only)", () => {
  const { subject, body } = buildDigest("niko", [
    { org: "Dallas Public Library", contactName: "Maria", nextActionText: "Call to confirm the workshop date" },
  ]);
  const combined = subject + body;
  assert.doesNotMatch(combined, /[–—]/, "no em or en dashes anywhere in digest text");
  assert.match(body, /Dallas Public Library \(Maria\)/);
  assert.match(body, /Call to confirm the workshop date/);
});

test("buildDigest handles the empty queue without inventing dashes or false urgency", () => {
  const { subject, body } = buildDigest("lokeya", []);
  assert.match(subject, /nothing due/);
  assert.doesNotMatch(subject + body, /[–—]/);
});

test("scheduler tick: sends exactly once per user per day, respects reviewDay/alarmTime", async () => {
  const db = getDb();
  const workspaceId = newId();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  const settings = { ...defaultSettings(), reviewDay: "MO", alarmTime: "09:00" };
  settingsRepo.initDefaults(db, workspaceId, settings);

  // Two users in the workspace.
  const usersRepo = await import("../src/db/usersRepo.js");
  const { hashPassword } = await import("../src/auth/passwords.js");
  const hash = await hashPassword("whatever-1234");
  usersRepo.createUser(db, { workspaceId, assignee: "niko", email: `niko-${newId()}@test.local`, passwordHash: hash });
  usersRepo.createUser(db, { workspaceId, assignee: "lokeya", email: `lokeya-${newId()}@test.local`, passwordHash: hash });

  // A Monday 09:00 America/Chicago instant: 2026-07-06 is a Monday.
  // 09:00 CDT = 14:00 UTC.
  const mondayNineAm = new Date("2026-07-06T14:00:00.000Z");
  const { byday, hhmm } = chicagoNow(mondayNineAm);
  assert.equal(byday, "MO");
  assert.equal(hhmm, "09:00");

  const transport = new ConsoleTransport();
  const firstRun = await checkAndSendDigests(db, transport, mondayNineAm);
  assert.equal(firstRun.length, 2, "both users should get a digest at their reviewDay/alarmTime");

  const secondRun = await checkAndSendDigests(db, transport, mondayNineAm);
  assert.equal(secondRun.length, 0, "must not send a second digest the same day (idempotent)");
  assert.equal(transport.sent.length, 2);
});

test("scheduler tick: does nothing outside the configured reviewDay/alarmTime", async () => {
  const db = getDb();
  const workspaceId = newId();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  settingsRepo.initDefaults(db, workspaceId, { ...defaultSettings(), reviewDay: "FR", alarmTime: "09:00" });
  const usersRepo = await import("../src/db/usersRepo.js");
  const { hashPassword } = await import("../src/auth/passwords.js");
  usersRepo.createUser(db, { workspaceId, assignee: "niko", email: `niko-${newId()}@test.local`, passwordHash: await hashPassword("x-1234") });

  const mondayNineAm = new Date("2026-07-06T14:00:00.000Z"); // Monday, not Friday
  const transport = new ConsoleTransport();
  const run = await checkAndSendDigests(db, transport, mondayNineAm);
  assert.equal(run.length, 0);
});
