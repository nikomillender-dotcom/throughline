import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, seedWorkspace, cookieClient } from "./testServer.js";

test("auth: login sets a session cookie, /api/auth/me reflects it, logout clears it", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password, user } = await seedWorkspace(db, { assignee: "niko" });
  const client = cookieClient(baseUrl);

  const loginRes = await client.login(email, password);
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  assert.equal(loginBody.assignee, "niko");

  const meRes = await client.get("/api/auth/me");
  assert.equal(meRes.status, 200);
  const me = await meRes.json();
  assert.equal(me.id, user.id);

  const logoutRes = await client.post("/api/auth/logout");
  assert.equal(logoutRes.status, 200);

  const meAfterLogout = await client.get("/api/auth/me");
  assert.equal(meAfterLogout.status, 401);
});

test("auth: wrong password is rejected", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  const res = await client.login(email, "wrong-password");
  assert.equal(res.status, 401);
});

test("bootstrap returns the full StoreFile shape", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const res = await client.get("/api/bootstrap");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.app, "throughline");
  assert.equal(body.schemaVersion, 2);
  assert.deepEqual(body.contacts, []);
  assert.deepEqual(body.activities, []);
  assert.ok(body.settings);
});

test("saveContact: create then update round-trips the exact contract shape", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);

  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const createRes = await client.put(`/api/contacts/${id}`, {
    org: "Dallas Public Library",
    contactName: "Maria",
    email: "",
    phone: "",
    prong: "community",
    stage: "new",
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: "2026-07-20",
    nextActionText: "Call to confirm",
    assignee: "niko",
    notes: "",
    status: "active",
    archivedReason: "",
    archivedAt: null,
    sequenceId: null,
    sequenceStep: null,
    cadenceOverrideDays: null,
    icsSequence: 0,
    calendarDirty: false,
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.id, id);
  assert.ok(created.createdAt);
  assert.ok(created.lastModified);

  const listRes = await client.get("/api/contacts");
  const list = await listRes.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].org, "Dallas Public Library");

  // Update: change the follow-up date, expect icsSequence to bump.
  const updateRes = await client.put(`/api/contacts/${id}`, { ...created, nextFollowUpDate: "2026-08-01" });
  assert.equal(updateRes.status, 200);
  const updated = await updateRes.json();
  assert.equal(updated.icsSequence, 1, "icsSequence must bump when nextFollowUpDate changes");
  assert.equal(updated.createdAt, created.createdAt, "createdAt must never change on update");
});

test("saveContact rejects INV-1 violation (active with no follow-up date) with 422, never partially applies", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const res = await client.put(`/api/contacts/${id}`, {
    org: "Bad Partner", contactName: "", email: "", phone: "", prong: "community", stage: "new",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "", nextActionText: "",
    assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });
  assert.equal(res.status, 422);
  const getRes = await client.get(`/api/contacts/${id}`);
  assert.equal(getRes.status, 404, "a rejected write must never partially apply");
});

test("archiveContact requires a non-empty reason (INV-2)", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  await client.put(`/api/contacts/${id}`, {
    org: "Archive Me", contactName: "", email: "", phone: "", prong: "school", stage: "warming",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-15", nextActionText: "",
    assignee: "lokeya", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });

  const emptyReasonRes = await client.post(`/api/contacts/${id}/archive`, { reason: "" });
  assert.equal(emptyReasonRes.status, 422);

  const okRes = await client.post(`/api/contacts/${id}/archive`, { reason: "Org closed permanently" });
  assert.equal(okRes.status, 200);
  const archived = await okRes.json();
  assert.equal(archived.status, "archived");
  assert.equal(archived.archivedReason, "Org closed permanently");
});

test("restoreContact requires a date (INV-1) and clears archived fields", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  await client.put(`/api/contacts/${id}`, {
    org: "Restore Me", contactName: "", email: "", phone: "", prong: "employer", stage: "dormant",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-15", nextActionText: "",
    assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });
  await client.post(`/api/contacts/${id}/archive`, { reason: "paused" });

  const badRes = await client.post(`/api/contacts/${id}/restore`, { nextFollowUpDate: "" });
  assert.equal(badRes.status, 422);

  const okRes = await client.post(`/api/contacts/${id}/restore`, { nextFollowUpDate: "2026-09-01" });
  assert.equal(okRes.status, 200);
  const restored = await okRes.json();
  assert.equal(restored.status, "active");
  assert.equal(restored.archivedReason, "");
  assert.equal(restored.archivedAt, null);
  assert.equal(restored.nextFollowUpDate, "2026-09-01");
});

test("Fix A1: a session in workspace B cannot read or overwrite a record that lives in workspace A, even with the exact id", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const a = await seedWorkspace(db, { assignee: "niko" });
  const b = await seedWorkspace(db, { assignee: "niko" });
  const clientA = cookieClient(baseUrl);
  const clientB = cookieClient(baseUrl);
  await clientA.login(a.email, a.password);
  await clientB.login(b.email, b.password);

  const sharedId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  await clientA.put(`/api/contacts/${sharedId}`, {
    org: "Workspace A Secret Org", contactName: "", email: "", phone: "", prong: "community", stage: "new",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "",
    assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });

  // B has never seen this id; GET must 404, never leak A's data.
  const getFromB = await clientB.get(`/api/contacts/${sharedId}`);
  assert.equal(getFromB.status, 404);

  // B PUTting the SAME id must CREATE a new row scoped to B, not touch A's row.
  const putFromB = await clientB.put(`/api/contacts/${sharedId}`, {
    org: "Workspace B Org", contactName: "", email: "", phone: "", prong: "school", stage: "new",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-08-01", nextActionText: "",
    assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });
  assert.equal(putFromB.status, 201, "B must CREATE, not update A's row");

  const aStillIntact = await clientA.get(`/api/contacts/${sharedId}`);
  const aBody = await aStillIntact.json();
  assert.equal(aBody.org, "Workspace A Secret Org", "A's record must be untouched by B's write to the same id");
});

test("saveSettings never changes schemaVersion even if the client sends one", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const res = await client.patch("/api/settings", { schemaVersion: 999, alarmTime: "10:30" });
  const body = await res.json();
  assert.equal(body.schemaVersion, 2);
  assert.equal(body.alarmTime, "10:30");
});

test("export/import round trip, then wipe truly purges everything", async (t) => {
  const { db, baseUrl, close } = await startTestServer();
  t.after(close);
  const { email, password } = await seedWorkspace(db);
  const client = cookieClient(baseUrl);
  await client.login(email, password);
  const id = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  await client.put(`/api/contacts/${id}`, {
    org: "Export Me", contactName: "", email: "", phone: "", prong: "community", stage: "new",
    lastContactDate: null, promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "",
    assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
    sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
  });

  const exportRes = await client.get("/api/export");
  const exported = await exportRes.json();
  assert.equal(exported.contacts.length, 1);
  assert.ok(exported.exportedAt);

  const wipeRes = await client.post("/api/wipe");
  assert.equal(wipeRes.status, 200);
  const afterWipeList = await (await client.get("/api/contacts")).json();
  assert.deepEqual(afterWipeList, []);

  const reimportRes = await client.post("/api/import", exported);
  const mergeResult = await reimportRes.json();
  assert.equal(mergeResult.added.length, 1, "wipe truly purged the data, so re-importing the export sees it as new (added), not a duplicate-skip");
});

test("CORS: only the allowlisted origin gets Access-Control-Allow-Origin", async (t) => {
  const { baseUrl, close } = await startTestServer();
  t.after(close);
  const allowed = await fetch(baseUrl + "/api/auth/me", { headers: { Origin: "http://localhost:5173" } });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "http://localhost:5173");
  const disallowed = await fetch(baseUrl + "/api/auth/me", { headers: { Origin: "https://evil.example" } });
  assert.equal(disallowed.headers.get("access-control-allow-origin"), null);
});

test("security headers present on every response", async (t) => {
  const { baseUrl, close } = await startTestServer();
  t.after(close);
  const res = await fetch(baseUrl + "/api/auth/me");
  assert.ok(res.headers.get("strict-transport-security"));
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});
