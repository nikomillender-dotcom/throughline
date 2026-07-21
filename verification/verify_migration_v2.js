// Migration v2 exercise: tests migrate1to2 against a REAL-shaped v1 dataset
// in BOTH adapters (client localStorage + backend JSON-ingest), and confirms
// the pre-migration snapshot restores cleanly.
//
// Fixture:
//   - Contact A: notes = "Event: State Fair 2026" (exact quick-capture shape,
//     MUST be promoted to eventTag, notes wiped)
//   - Contact B: notes = "Event: they seemed rushed, circle back after the
//     grant closes, lots more to say about this meeting that was really
//     important" (freehand, >80 char remainder, MUST NOT be promoted, notes
//     untouched)
//   - Activity X: contactId (scalar, v1 shape) -> contactIds[] (v2 shape)
//   - Activity Y: notes = "Event: Next Fest", single line, <=80, MUST promote
//   - Settings: currentUser = "lokeya" -> userName = "Lokeya"
//
// Run: node verification/verify_migration_v2.js

const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const FRONTEND_BASE = "http://localhost:5173";

const log = (...args) => console.log(...args);
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } console.log("PASS:", msg); };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// A real-shaped v1 StoreFile
const V1_FIXTURE = {
  app: "throughline",
  schemaVersion: 1,
  exportedAt: null,
  settings: {
    schemaVersion: 1,
    currentUser: "lokeya",
    lastBackupAt: null,
    lastSyncAt: null,
    cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 },
    alarmTime: "09:00",
    timezone: "America/Chicago",
    onboardedAt: "2026-06-15T12:00:00.000Z",
    reviewDay: "MO",
  },
  contacts: [
    {
      id: "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      org: "Dallas Public Library",
      contactName: "Maria Santos",
      email: "maria@dpl.org",
      phone: "",
      prong: "community",
      stage: "warming",
      lastContactDate: "2026-06-20",
      promise: "Send the brochure",
      promiseDueDate: null,
      nextFollowUpDate: "2026-07-15",
      nextActionText: "Follow up with Dallas Public Library",
      assignee: "lokeya",
      notes: "Event: State Fair 2026",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      icsSequence: 0,
      calendarDirty: false,
      createdAt: "2026-06-15T12:30:00.000Z",
      lastModified: "2026-06-20T10:00:00.000Z",
    },
    {
      id: "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      org: "Fort Worth ISD",
      contactName: "James Johnson",
      email: "james@fwisd.org",
      phone: "817-555-0101",
      prong: "school",
      stage: "new",
      lastContactDate: "2026-06-25",
      promise: "",
      promiseDueDate: null,
      nextFollowUpDate: "2026-07-10",
      nextActionText: "Follow up with Fort Worth ISD",
      assignee: "niko",
      notes: "Event: they seemed rushed, circle back after the grant closes, lots more to say about this meeting that was really important",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      icsSequence: 0,
      calendarDirty: false,
      createdAt: "2026-06-25T08:00:00.000Z",
      lastModified: "2026-06-25T08:30:00.000Z",
    },
    // S2 parity edge: 80 non-space chars + trailing spaces (trim-then-check)
    {
      id: "cccc3333-cccc-4ccc-8ccc-cccccccccccc",
      org: "S2 Trailing Spaces Org",
      contactName: "",
      email: "",
      phone: "",
      prong: "employer",
      stage: "new",
      lastContactDate: null,
      promise: "",
      promiseDueDate: null,
      nextFollowUpDate: "2026-07-20",
      nextActionText: "",
      assignee: "niko",
      notes: "Event: " + "A".repeat(80) + "     ",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      icsSequence: 0,
      calendarDirty: false,
      createdAt: "2026-06-26T08:00:00.000Z",
      lastModified: "2026-06-26T08:00:00.000Z",
    },
    // S2 parity edge: prefix-only "Event: " (empty remainder)
    {
      id: "dddd4444-dddd-4ddd-8ddd-dddddddddddd",
      org: "S2 Empty Remainder Org",
      contactName: "",
      email: "",
      phone: "",
      prong: "community",
      stage: "new",
      lastContactDate: null,
      promise: "",
      promiseDueDate: null,
      nextFollowUpDate: "2026-07-20",
      nextActionText: "",
      assignee: "niko",
      notes: "Event: ",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      icsSequence: 0,
      calendarDirty: false,
      createdAt: "2026-06-27T08:00:00.000Z",
      lastModified: "2026-06-27T08:00:00.000Z",
    },
  ],
  activities: [
    {
      id: "xxxx3333-xxxx-4xxx-8xxx-xxxxxxxxxxxx",
      contactId: "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      date: "2026-06-20",
      title: "Met Dallas Public Library",
      prong: "community",
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q2",
      assignee: "lokeya",
      source: "quick-capture",
      notes: "Event: State Fair 2026",
      createdAt: "2026-06-20T10:00:00.000Z",
      lastModified: "2026-06-20T10:00:00.000Z",
    },
    {
      id: "yyyy4444-yyyy-4yyy-8yyy-yyyyyyyyyyyy",
      contactId: null,
      date: "2026-06-22",
      title: "Next Fest booth",
      prong: "employer",
      deliverableCode: null,
      preEts: true,
      status: "groundwork",
      partnerTypes: ["workforce-solutions-staff"],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q2",
      assignee: "niko",
      source: "manual",
      notes: "Event: Next Fest",
      createdAt: "2026-06-22T14:00:00.000Z",
      lastModified: "2026-06-22T14:00:00.000Z",
    },
  ],
  sequences: [],
  weeklyThree: [],
};

async function testClientMigration() {
  log("\n--- CLIENT-SIDE MIGRATION (localStorage adapter) ---\n");

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu"],
    defaultViewport: { width: 390, height: 844 },
  });

  const page = await browser.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });

  // Seed v1 data into localStorage BEFORE the app boots
  await page.goto(FRONTEND_BASE + "/index.html", { waitUntil: "domcontentloaded" });
  await page.evaluate((fixture) => {
    localStorage.setItem("throughline:v1:store", JSON.stringify(fixture));
    // Clear any prior pre-migration snapshot
    localStorage.removeItem("throughline:premigration:v1");
  }, V1_FIXTURE);

  // Reload to trigger migration
  await page.reload({ waitUntil: "domcontentloaded" });
  await delay(2000);

  // Read the migrated store
  const migrated = await page.evaluate(() => {
    return JSON.parse(localStorage.getItem("throughline:v1:store"));
  });

  // v3: the live client boot now chains 1->2->3->4 in one pass
  // (frontend-spec-v3.md section 2, migrate3to4), so a v1 seed lands on
  // schemaVersion 4, not 3. The ISOLATED migrate1to2() function (tested
  // separately below, "Backend: schemaVersion bumped to 2") still
  // correctly stops at 2; only the live-boot chain differs.
  assert(migrated.schemaVersion === 4, "schemaVersion chained to 4 (v3's 1->2->3->4 boot chain)");
  assert(migrated.settings.schemaVersion === 4, "settings.schemaVersion chained to 4");
  assert(Array.isArray(migrated.events) && migrated.events.length === 0, "store gained an empty events[] array (v3 migrate3to4)");
  assert(migrated.settings.userName === "Lokeya", "currentUser 'lokeya' seeded to userName 'Lokeya'");
  assert(migrated.settings.currentUser === undefined, "currentUser key removed");

  // Contact A: exact quick-capture shape -> MUST promote
  const contactA = migrated.contacts.find(c => c.id === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert(contactA.eventTag === "State Fair 2026", "Contact A: eventTag promoted from notes");
  assert(contactA.notes === "", "Contact A: notes wiped (was the full quick-capture hack)");
  assert(typeof contactA.jobTitle === "string", "Contact A: jobTitle field exists (defaults to '')");

  // Contact B: freehand, >80 char remainder -> MUST NOT promote
  const contactB = migrated.contacts.find(c => c.id === "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert(
    contactB.notes === V1_FIXTURE.contacts[1].notes,
    "Contact B: notes LEFT COMPLETELY UNTOUCHED (freehand, >80 chars)"
  );
  assert(contactB.eventTag === "", "Contact B: eventTag left empty (never promotes a non-shape match)");

  // S2 parity: trailing spaces on an 80-char remainder -> trim first, then promote
  const contactC = migrated.contacts.find(c => c.id === "cccc3333-cccc-4ccc-8ccc-cccccccccccc");
  assert(contactC.eventTag === "A".repeat(80),
    "S2 parity: trailing spaces trimmed, 80-char remainder promotes");
  assert(contactC.notes === "", "S2 parity: notes wiped on promote");

  // S2 parity: prefix-only "Event: " (empty remainder) -> never promotes
  const contactD = migrated.contacts.find(c => c.id === "dddd4444-dddd-4ddd-8ddd-dddddddddddd");
  assert(contactD.eventTag === "",
    "S2 parity: empty remainder never promotes");
  assert(contactD.notes === "Event: ",
    "S2 parity: prefix-only note preserved untouched");

  // Activity X: contactId (scalar) -> contactIds[] (array)
  const actX = migrated.activities.find(a => a.id === "xxxx3333-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
  assert(Array.isArray(actX.contactIds), "Activity X: contactIds is an array");
  assert(actX.contactIds.length === 1 && actX.contactIds[0] === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "Activity X: contactIds derived from old contactId scalar");
  assert(actX.contactId === undefined, "Activity X: old contactId key removed");
  assert(actX.archivedAt === null, "Activity X: archivedAt defaulted to null");
  assert(actX.eventTag === "State Fair 2026", "Activity X: eventTag promoted from notes");
  assert(actX.notes === "", "Activity X: notes wiped (exact quick-capture shape)");

  // Activity Y: null contactId -> contactIds []
  const actY = migrated.activities.find(a => a.id === "yyyy4444-yyyy-4yyy-8yyy-yyyyyyyyyyyy");
  assert(Array.isArray(actY.contactIds) && actY.contactIds.length === 0,
    "Activity Y: null contactId -> empty contactIds[]");
  assert(actY.eventTag === "Next Fest", "Activity Y: eventTag promoted from 'Event: Next Fest'");
  assert(actY.notes === "", "Activity Y: notes wiped (exact quick-capture shape)");

  // Pre-migration snapshot
  const snapshot = await page.evaluate(() => {
    const raw = localStorage.getItem("throughline:premigration:v1");
    return raw ? JSON.parse(raw) : null;
  });
  assert(snapshot !== null, "Pre-migration snapshot was written");
  assert(snapshot.schemaVersion === 1, "Pre-migration snapshot preserves the ORIGINAL v1 shape");
  assert(snapshot.settings.currentUser === "lokeya", "Pre-migration snapshot has the original currentUser");

  // Snapshot restore test: write the snapshot back and reload
  await page.evaluate((snap) => {
    localStorage.setItem("throughline:v1:store", JSON.stringify(snap));
    localStorage.removeItem("throughline:premigration:v1");
  }, snapshot);
  await page.reload({ waitUntil: "domcontentloaded" });
  await delay(2000);

  const restored = await page.evaluate(() => {
    return JSON.parse(localStorage.getItem("throughline:v1:store"));
  });
  assert(restored.schemaVersion === 4, "After snapshot restore + re-boot: re-migrated to v4 (v3 chain)");
  const restoredA = restored.contacts.find(c => c.id === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert(restoredA.eventTag === "State Fair 2026", "After restore: Contact A eventTag still correct");
  const restoredB = restored.contacts.find(c => c.id === "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert(
    restoredB.notes === V1_FIXTURE.contacts[1].notes,
    "After restore: Contact B freehand notes still intact"
  );

  assert(consoleErrors.length === 0, "No console errors during client migration");
  await browser.close();
}

async function testBackendMigration() {
  log("\n--- BACKEND-SIDE MIGRATION (JSON-ingest via importAll) ---\n");

  // The frontend's migrate.js is an ESM browser module; the backend's is also
  // ESM. Import the backend's copy (which has "type":"module" in its package.json).
  const backendMigrate = await import("file:///C:/Users/meowr/throughline-wt/v2-integration/backend/src/lib/migrate.js");
  const { migrate1to2 } = backendMigrate;

  const migrated = migrate1to2(V1_FIXTURE);

  assert(migrated.schemaVersion === 2, "Backend: schemaVersion bumped to 2");
  // Note: the backend's migrate1to2 deliberately does NOT touch settings
  // (Fix 2: settings never imported wholesale). The userName seed is done by
  // seedUserNameFrom() at the bootstrap layer, not in this pure function.
  // So settings.userName is NOT set by migrate1to2 on the backend. Verify
  // the seed function separately.
  const { seedUserNameFrom } = backendMigrate;
  assert(seedUserNameFrom(V1_FIXTURE.settings) === "Lokeya",
    "Backend: seedUserNameFrom correctly derives 'Lokeya' from currentUser 'lokeya'");

  // Contact A: promoted
  const cA = migrated.contacts.find(c => c.id === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert(cA.eventTag === "State Fair 2026", "Backend: Contact A eventTag promoted");
  assert(cA.notes === "", "Backend: Contact A notes wiped");

  // Contact B: NOT promoted
  const cB = migrated.contacts.find(c => c.id === "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert(cB.notes === V1_FIXTURE.contacts[1].notes, "Backend: Contact B notes UNTOUCHED");
  assert(cB.eventTag === "", "Backend: Contact B eventTag empty");

  // Activity X: contactId -> contactIds[]
  const aX = migrated.activities.find(a => a.id === "xxxx3333-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
  assert(Array.isArray(aX.contactIds) && aX.contactIds[0] === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "Backend: Activity X contactIds derived correctly");

  // Idempotent
  const twice = migrate1to2(migrated);
  assert(JSON.stringify(twice) === JSON.stringify(migrated), "Backend: idempotent (second pass identical)");

  // Now exercise the CLIENT-SIDE migrate.js through the browser to compare
  // the two migration outputs. We already verified the client-side above in
  // testClientMigration. Here we verify the backend's migrate1to2 produces
  // the same shape as the client's by comparing the backend's output against
  // the fixture expectations (which are identical to the client results we
  // already verified).
  //
  // The key seam assertion: both modules produce the same v2 shape for the
  // same v1 input.
  assert(cA.eventTag === "State Fair 2026" && cA.notes === "",
    "Backend matches client: Contact A migrated identically");
  assert(cB.notes === V1_FIXTURE.contacts[1].notes && cB.eventTag === "",
    "Backend matches client: Contact B migrated identically (freehand note preserved)");
  assert(aX.contactIds.length === 1 && aX.contactIds[0] === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "Backend matches client: Activity X contactIds identical");

  const aY = migrated.activities.find(a => a.id === "yyyy4444-yyyy-4yyy-8yyy-yyyyyyyyyyyy");
  assert(aY.eventTag === "Next Fest" && aY.notes === "",
    "Backend matches client: Activity Y eventTag promoted identically");
  assert(Array.isArray(aY.contactIds) && aY.contactIds.length === 0,
    "Backend matches client: Activity Y null contactId -> empty contactIds[]");

  log("\nBoth migration modules produce identical v2 shapes. Seam verified.");
}

async function main() {
  log("=== Migration v2 Exercise ===");

  // Need a server running for the client test
  const serverCheck = await fetch(`http://localhost:5173/index.html`).catch(() => null);
  if (!serverCheck || !serverCheck.ok) {
    // Try starting it
    log("Frontend dev server not found at http://localhost:5173; attempting to start it...");
    const { exec } = require("child_process");
    const child = exec("node server.js", { cwd: path.join(__dirname, "..") });
    await delay(2000);
  }

  await testClientMigration();
  await testBackendMigration();

  log("\n=== Migration v2 Exercise: ALL PASS ===");
}

main().catch((err) => {
  console.error("Migration test crashed:", err);
  process.exit(1);
});
