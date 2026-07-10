import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, seedWorkspace, cookieClient } from "./testServer.js";
import { getDb } from "../src/db/connection.js";
import { getMaxSequence } from "../src/db/feedRepo.js";
import { sequenceForContact } from "../src/services/feedSequence.js";
import { nowISO } from "../src/lib/dateUtil.js";

test("feed: rotate issues a token that serves the calendar, PII-minimized", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db, { assignee: "niko" });
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const id = "12121212-1212-4121-8121-121212121212";
  await client.put(`/api/contacts/${id}`, {
    org: "Feed Test Org", contactName: "Jordan", email: "jordan@example.com", phone: "555-0100",
    prong: "community", stage: "new", lastContactDate: null,
    promise: "", // v2.1: server-projected, ignored on a direct write (section 3)
    promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "Call Jordan back",
    assignee: "niko", notes: "Private notes that must never leak into the feed",
    status: "active", archivedReason: "", archivedAt: null, sequenceId: null, sequenceStep: null,
    cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });

  // v2.1: the ONLY legitimate path to a non-empty contact.promise is the
  // projection, fed by an open activity promise (section 3).
  const activityId = "12121212-1212-4121-8121-1212121212ac";
  await client.put(`/api/activities/${activityId}`, {
    contactIds: [id], date: "2026-07-09", title: "Feed test touch", prong: "community",
    eventTag: "", deliverableCode: null, preEts: false, status: "completed", partnerTypes: [],
    reportParagraph: "", pasteTarget: "", quarterKey: "2026-Q3", assignee: "niko", source: "manual",
    notes: "",
    promise: "Secret promise text that must never leak into the feed",
    promiseDueDate: "2026-08-01", promiseStatus: "open", archivedAt: null,
  });
  const projected = await (await client.get(`/api/contacts/${id}`)).json();
  assert.equal(projected.promise, "Secret promise text that must never leak into the feed", "the projection must actually be populated for this to be a real test of the feed's PII minimization");

  const rotateRes = await client.post("/api/feed/rotate");
  assert.equal(rotateRes.status, 200);
  const { url } = await rotateRes.json();

  const feedRes = await fetch(baseUrl + url);
  assert.equal(feedRes.status, 200);
  const ics = await feedRes.text();
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:Follow up: Feed Test Org \(Jordan\)/);
  assert.doesNotMatch(ics, /Secret promise text/);
  assert.doesNotMatch(ics, /Private notes/);
  assert.doesNotMatch(ics, /jordan@example\.com/);
  assert.doesNotMatch(ics, /555-0100/);
});

test("feed: rotating invalidates the old token", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const first = await (await client.post("/api/feed/rotate")).json();
  const firstFeedRes = await fetch(baseUrl + first.url);
  assert.equal(firstFeedRes.status, 200);

  const second = await (await client.post("/api/feed/rotate")).json();
  assert.notEqual(second.token, first.token);

  const oldTokenRes = await fetch(baseUrl + first.url);
  assert.equal(oldTokenRes.status, 404, "a rotated-out token must stop working");

  const newTokenRes = await fetch(baseUrl + second.url);
  assert.equal(newTokenRes.status, 200);
});

test("feed: an unknown token 404s exactly like a bad path (no oracle)", async (t) => {
  const { baseUrl, close } = await startTestServer();
  t.after(close);
  const res = await fetch(baseUrl + "/feed/totally-made-up-token.ics");
  assert.equal(res.status, 404);
});

test("Fix A4: feed SEQUENCE never goes backwards even if the stored icsSequence does", () => {
  const db = getDb();
  const workspaceId = "ws-a4-test";
  db.prepare("INSERT OR IGNORE INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  const contact = { id: "contact-a4-test" };
  const first = sequenceForContact(db, workspaceId, { ...contact, icsSequence: 5 });
  assert.equal(first, 5);
  // Simulate a merge landing a record whose icsSequence regressed to 2.
  const second = sequenceForContact(db, workspaceId, { ...contact, icsSequence: 2 });
  assert.equal(second, 5, "must clamp to the previously published max, never regress");
  assert.equal(getMaxSequence(db, workspaceId, "contact-a4-test-followup@throughline.local"), 5);
  // A genuine advance past the published max must still go through.
  const third = sequenceForContact(db, workspaceId, { ...contact, icsSequence: 9 });
  assert.equal(third, 9);
});
