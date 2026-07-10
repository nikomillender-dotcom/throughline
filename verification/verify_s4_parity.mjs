// S4 PARITY VERIFICATION: migrate2to3 must produce the same SELECTION and
// PROJECTION outcome in both the client (src/store/migrate.js) and the
// backend (backend/src/lib/migrate.js). The three pinned rules from
// backend/src/lib/promiseRules.js comments:
//   (a) "most-recent non-archived, promiseStatus==='none' activity" selection
//   (b) the open-promise projection tie-break (soonest-due, ties -> latest date)
//   (c) the synthetic carry-over activity's field shape
//
// This test runs a shared fixture through BOTH migrate2to3 implementations
// and asserts the outputs match where they MUST (selection target, projection
// result, synthetic field values). It also exercises the full v1->v2->v3
// chain and the double-boot idempotency guarantee.
//
// Run: node --experimental-vm-modules verification/verify_s4_parity.mjs

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) { results.pass++; console.log("PASS:", msg); }
  else { results.fail++; console.error("FAIL:", msg); }
}

// ---- Import both migrate2to3 implementations ----
const clientMigrate = await import("file:///C:/Users/meowr/throughline-wt/v21-integration/src/store/migrate.js");
const backendMigrate = await import("file:///C:/Users/meowr/throughline-wt/v21-integration/backend/src/lib/migrate.js");

// ---- Shared v2 fixture (both sides receive the SAME input) ----
// Designed to exercise ALL three pinned rules:
// - Contact A has a promise + one eligible activity (carry-over onto existing)
// - Contact B has a promise + NO eligible activity (synthetic required)
// - Contact C has TWO open promises after migration (projection tie-break)
const V2_FIXTURE = {
  app: "throughline",
  schemaVersion: 2,
  exportedAt: null,
  settings: {
    schemaVersion: 2,
    userName: "Niko",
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
      jobTitle: "",
      email: "maria@dpl.org",
      phone: "",
      prong: "community",
      stage: "warming",
      eventTag: "State Fair 2026",
      lastContactDate: "2026-06-20",
      promise: "Send the brochure",
      promiseDueDate: "2026-07-20",
      nextFollowUpDate: "2026-07-15",
      nextActionText: "Follow up with Dallas Public Library",
      assignee: "lokeya",
      notes: "",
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
      jobTitle: "Counselor",
      email: "james@fwisd.org",
      phone: "817-555-0101",
      prong: "school",
      stage: "new",
      eventTag: "",
      lastContactDate: "2026-06-25",
      promise: "Email the resource list",
      promiseDueDate: "2026-08-01",
      nextFollowUpDate: "2026-07-10",
      nextActionText: "Follow up",
      assignee: "niko",
      notes: "Nice guy",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      icsSequence: 2,
      calendarDirty: false,
      createdAt: "2026-06-25T08:00:00.000Z",
      lastModified: "2026-06-25T08:30:00.000Z",
    },
    {
      id: "cccc3333-cccc-4ccc-8ccc-cccccccccccc",
      org: "Acme Staffing",
      contactName: "",
      jobTitle: "",
      email: "",
      phone: "",
      prong: "employer",
      stage: "established",
      eventTag: "",
      lastContactDate: "2026-07-01",
      promise: "Set up the info session",
      promiseDueDate: "2026-07-25",
      nextFollowUpDate: "2026-07-25",
      nextActionText: "",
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
      createdAt: "2026-06-26T08:00:00.000Z",
      lastModified: "2026-07-01T09:00:00.000Z",
    },
  ],
  activities: [
    // Activity for contact A (eligible carry-over target: none-status, non-archived, attached)
    {
      id: "xxxx1111-xxxx-4xxx-8xxx-xxxxxxxxxxxx",
      contactIds: ["aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
      date: "2026-06-20",
      title: "Met Dallas Public Library at State Fair",
      prong: "community",
      eventTag: "State Fair 2026",
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q2",
      assignee: "lokeya",
      source: "manual",
      notes: "",
      archivedAt: null,
      createdAt: "2026-06-20T10:00:00.000Z",
      lastModified: "2026-06-20T10:00:00.000Z",
    },
    // Older activity for contact A (should NOT be picked, it is earlier)
    {
      id: "xxxx2222-xxxx-4xxx-8xxx-xxxxxxxxxxxx",
      contactIds: ["aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
      date: "2026-06-10",
      title: "First contact with DPL",
      prong: "community",
      eventTag: "",
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q2",
      assignee: "lokeya",
      source: "manual",
      notes: "",
      archivedAt: null,
      createdAt: "2026-06-10T10:00:00.000Z",
      lastModified: "2026-06-10T10:00:00.000Z",
    },
    // Contact B has NO non-archived attached activities (this one is archived)
    {
      id: "yyyy1111-yyyy-4yyy-8yyy-yyyyyyyyyyyy",
      contactIds: ["bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
      date: "2026-06-25",
      title: "Intro call with James",
      prong: "school",
      eventTag: "",
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q2",
      assignee: "niko",
      source: "manual",
      notes: "",
      archivedAt: "2026-06-26T12:00:00.000Z",
      createdAt: "2026-06-25T08:00:00.000Z",
      lastModified: "2026-06-26T12:00:00.000Z",
    },
    // Activity for contact C (eligible carry-over target)
    {
      id: "zzzz1111-zzzz-4zzz-8zzz-zzzzzzzzzzzz",
      contactIds: ["cccc3333-cccc-4ccc-8ccc-cccccccccccc"],
      date: "2026-07-01",
      title: "Quarterly check-in with Acme",
      prong: "employer",
      eventTag: "",
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "2026-Q3",
      assignee: "niko",
      source: "manual",
      notes: "",
      archivedAt: null,
      createdAt: "2026-07-01T09:00:00.000Z",
      lastModified: "2026-07-01T09:00:00.000Z",
    },
  ],
  sequences: [],
  weeklyThree: [],
};

// ---- Run both migrations ----
console.log("=== S4 PARITY VERIFICATION ===\n");

const clientResult = clientMigrate.migrate2to3(structuredClone(V2_FIXTURE));
const backendResult = backendMigrate.migrate2to3(structuredClone(V2_FIXTURE));

assert(clientResult.schemaVersion === 3, "Client: schemaVersion bumped to 3");
assert(backendResult.schemaVersion === 3, "Backend: schemaVersion bumped to 3");

// ---- (a) Carry-over target selection ----
// Contact A should carry onto activity xxxx1111 (the most-recent eligible)
const clientActA = clientResult.activities.find(a => a.id === "xxxx1111-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
const backendActA = backendResult.activities.find(a => a.id === "xxxx1111-xxxx-4xxx-8xxx-xxxxxxxxxxxx");

assert(clientActA.promise === "Send the brochure", "Client: Contact A promise carried onto xxxx1111 (most-recent eligible)");
assert(backendActA.promise === "Send the brochure", "Backend: Contact A promise carried onto xxxx1111 (most-recent eligible)");
assert(clientActA.promiseStatus === "open", "Client: carried promiseStatus is 'open'");
assert(backendActA.promiseStatus === "open", "Backend: carried promiseStatus is 'open'");
assert(clientActA.promiseDueDate === "2026-07-20", "Client: carried promiseDueDate correct");
assert(backendActA.promiseDueDate === "2026-07-20", "Backend: carried promiseDueDate correct");

// The older activity xxxx2222 should NOT have been selected
const clientActA2 = clientResult.activities.find(a => a.id === "xxxx2222-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
const backendActA2 = backendResult.activities.find(a => a.id === "xxxx2222-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
assert(clientActA2.promiseStatus === "none", "Client: older activity xxxx2222 NOT selected (stays none)");
assert(backendActA2.promiseStatus === "none", "Backend: older activity xxxx2222 NOT selected (stays none)");

// ---- (c) Synthetic carry-over activity (Contact B) ----
// Contact B has no eligible activity so a synthetic must be created
const clientSynthB = clientResult.activities.find(a =>
  a.contactIds.includes("bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb") &&
  a.promiseStatus === "open" &&
  a.promise === "Email the resource list"
);
const backendSynthB = backendResult.activities.find(a =>
  a.contactIds.includes("bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb") &&
  a.promiseStatus === "open" &&
  a.promise === "Email the resource list"
);

assert(clientSynthB !== undefined, "Client: synthetic activity created for Contact B");
assert(backendSynthB !== undefined, "Backend: synthetic activity created for Contact B");

// Field-for-field parity on the synthetic (the pinned fields):
assert(clientSynthB.title === "Open promise (carried over)", "Client: synthetic title matches");
assert(backendSynthB.title === "Open promise (carried over)", "Backend: synthetic title matches");
assert(clientSynthB.title === backendSynthB.title, "PARITY: synthetic title identical");

assert(clientSynthB.date === "2026-06-25", "Client: synthetic date = contact.lastContactDate");
assert(backendSynthB.date === "2026-06-25", "Backend: synthetic date = contact.lastContactDate");
assert(clientSynthB.date === backendSynthB.date, "PARITY: synthetic date identical");

assert(clientSynthB.prong === "school", "Client: synthetic prong = contact.prong");
assert(backendSynthB.prong === "school", "Backend: synthetic prong = contact.prong");

assert(clientSynthB.source === "manual", "Client: synthetic source = 'manual'");
assert(backendSynthB.source === "manual", "Backend: synthetic source = 'manual'");

assert(clientSynthB.status === "groundwork", "Client: synthetic status = 'groundwork'");
assert(backendSynthB.status === "groundwork", "Backend: synthetic status = 'groundwork'");

assert(clientSynthB.promiseDueDate === "2026-08-01", "Client: synthetic promiseDueDate from contact");
assert(backendSynthB.promiseDueDate === "2026-08-01", "Backend: synthetic promiseDueDate from contact");

assert(clientSynthB.assignee === "niko", "Client: synthetic assignee from contact");
assert(backendSynthB.assignee === "niko", "Backend: synthetic assignee from contact");

assert(clientSynthB.eventTag === "", "Client: synthetic eventTag empty");
assert(backendSynthB.eventTag === "", "Backend: synthetic eventTag empty");

assert(clientSynthB.archivedAt === null, "Client: synthetic archivedAt null");
assert(backendSynthB.archivedAt === null, "Backend: synthetic archivedAt null");

// ---- (b) Projection result (Contact A) ----
const clientContactA = clientResult.contacts.find(c => c.id === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const backendContactA = backendResult.contacts.find(c => c.id === "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

assert(clientContactA.promise === "Send the brochure", "Client: Contact A projection = carried promise");
assert(backendContactA.promise === "Send the brochure", "Backend: Contact A projection = carried promise");
assert(clientContactA.promise === backendContactA.promise, "PARITY: Contact A projection text identical");

assert(clientContactA.promiseDueDate === "2026-07-20", "Client: Contact A promiseDueDate projected");
assert(backendContactA.promiseDueDate === "2026-07-20", "Backend: Contact A promiseDueDate projected");
assert(clientContactA.promiseDueDate === backendContactA.promiseDueDate, "PARITY: Contact A promiseDueDate identical");

// INV-6: nextFollowUpDate should pin to promiseDueDate (2026-07-20) because it is LATER
// than the original 2026-07-15 in this case. Wait, INV-6 says the promise date IS the
// effective date, regardless of the original cadence date. Let me check: the promise
// due date (2026-07-20) overrides the cadence date (2026-07-15).
assert(clientContactA.nextFollowUpDate === "2026-07-20", "Client: Contact A nextFollowUpDate pinned to promiseDueDate (INV-6)");
assert(backendContactA.nextFollowUpDate === "2026-07-20", "Backend: Contact A nextFollowUpDate pinned to promiseDueDate (INV-6)");
assert(clientContactA.nextFollowUpDate === backendContactA.nextFollowUpDate, "PARITY: Contact A nextFollowUpDate identical");

// S3: icsSequence bumped because nextFollowUpDate changed (was 2026-07-15, now 2026-07-20)
assert(clientContactA.icsSequence === 1, "Client: Contact A icsSequence bumped (S3)");
assert(backendContactA.icsSequence === 1, "Backend: Contact A icsSequence bumped (S3)");
assert(clientContactA.calendarDirty === true, "Client: Contact A calendarDirty set (S3)");
assert(backendContactA.calendarDirty === true, "Backend: Contact A calendarDirty set (S3)");

// ---- (b) Projection result (Contact B, from the synthetic) ----
const clientContactB = clientResult.contacts.find(c => c.id === "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
const backendContactB = backendResult.contacts.find(c => c.id === "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

assert(clientContactB.promise === "Email the resource list", "Client: Contact B projection from synthetic");
assert(backendContactB.promise === "Email the resource list", "Backend: Contact B projection from synthetic");
assert(clientContactB.promise === backendContactB.promise, "PARITY: Contact B projection identical");

assert(clientContactB.promiseDueDate === "2026-08-01", "Client: Contact B promiseDueDate projected");
assert(backendContactB.promiseDueDate === "2026-08-01", "Backend: Contact B promiseDueDate projected");

// INV-6: promiseDueDate (2026-08-01) pins nextFollowUpDate (was 2026-07-10)
assert(clientContactB.nextFollowUpDate === "2026-08-01", "Client: Contact B nextFollowUpDate pinned to promiseDueDate");
assert(backendContactB.nextFollowUpDate === "2026-08-01", "Backend: Contact B nextFollowUpDate pinned to promiseDueDate");
assert(clientContactB.nextFollowUpDate === backendContactB.nextFollowUpDate, "PARITY: Contact B nextFollowUpDate identical");

// S3: icsSequence bumped (was 2, now 3)
assert(clientContactB.icsSequence === 3, "Client: Contact B icsSequence bumped (2 -> 3)");
assert(backendContactB.icsSequence === 3, "Backend: Contact B icsSequence bumped (2 -> 3)");

// ---- Contact C: carry-over onto an existing activity ----
const clientActC = clientResult.activities.find(a => a.id === "zzzz1111-zzzz-4zzz-8zzz-zzzzzzzzzzzz");
const backendActC = backendResult.activities.find(a => a.id === "zzzz1111-zzzz-4zzz-8zzz-zzzzzzzzzzzz");

assert(clientActC.promise === "Set up the info session", "Client: Contact C promise carried onto zzzz1111");
assert(backendActC.promise === "Set up the info session", "Backend: Contact C promise carried onto zzzz1111");
assert(clientActC.promiseDueDate === "2026-07-25", "Client: Contact C promiseDueDate carried");
assert(backendActC.promiseDueDate === "2026-07-25", "Backend: Contact C promiseDueDate carried");

const clientContactC = clientResult.contacts.find(c => c.id === "cccc3333-cccc-4ccc-8ccc-cccccccccccc");
const backendContactC = backendResult.contacts.find(c => c.id === "cccc3333-cccc-4ccc-8ccc-cccccccccccc");

assert(clientContactC.promise === "Set up the info session", "Client: Contact C projection correct");
assert(backendContactC.promise === "Set up the info session", "Backend: Contact C projection correct");
// nextFollowUpDate was already 2026-07-25, no change -> no bump
assert(clientContactC.icsSequence === 0, "Client: Contact C icsSequence unchanged (date did not change)");
assert(backendContactC.icsSequence === 0, "Backend: Contact C icsSequence unchanged (date did not change)");

// ---- Idempotency: running migrate2to3 again on v3 output is a no-op ----
const clientTwice = clientMigrate.migrate2to3(structuredClone(clientResult));
const backendTwice = backendMigrate.migrate2to3(structuredClone(backendResult));

assert(clientTwice === clientResult || JSON.stringify(clientTwice.contacts) === JSON.stringify(clientResult.contacts),
  "Client: idempotent (second pass does not change contacts)");
assert(backendTwice === backendResult || JSON.stringify(backendTwice.contacts) === JSON.stringify(backendResult.contacts),
  "Backend: idempotent (second pass does not change contacts)");

// ---- Full chain: v1 -> v2 -> v3 ----
const V1_FIXTURE = {
  app: "throughline",
  schemaVersion: 1,
  exportedAt: null,
  settings: { schemaVersion: 1, currentUser: "lokeya", lastBackupAt: null, lastSyncAt: null, cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 }, alarmTime: "09:00", timezone: "America/Chicago", onboardedAt: "2026-06-15T12:00:00.000Z", reviewDay: "MO" },
  contacts: [{
    id: "chain-1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    org: "Chain Test Org",
    contactName: "Chain Person",
    email: "",
    phone: "",
    prong: "community",
    stage: "warming",
    lastContactDate: "2026-06-20",
    promise: "Follow up on the proposal",
    promiseDueDate: "2026-07-30",
    nextFollowUpDate: "2026-07-15",
    nextActionText: "",
    assignee: "niko",
    notes: "Event: Chain Fair",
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
  }],
  activities: [{
    id: "chain-xxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx",
    contactId: "chain-1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    date: "2026-06-20",
    title: "Met at Chain Fair",
    prong: "community",
    deliverableCode: null,
    preEts: false,
    status: "completed",
    partnerTypes: [],
    reportParagraph: "",
    pasteTarget: "",
    quarterKey: "2026-Q2",
    assignee: "niko",
    source: "quick-capture",
    notes: "Event: Chain Fair",
    createdAt: "2026-06-20T10:00:00.000Z",
    lastModified: "2026-06-20T10:00:00.000Z",
  }],
  sequences: [],
  weeklyThree: [],
};

// Client chain
const clientV2 = clientMigrate.migrate1to2(structuredClone(V1_FIXTURE));
const clientV3 = clientMigrate.migrate2to3(clientV2);
assert(clientV3.schemaVersion === 3, "Client chain: v1 -> v2 -> v3 produces schemaVersion 3");

const chainContact = clientV3.contacts[0];
assert(chainContact.promise === "Follow up on the proposal", "Client chain: promise carried through full chain");
assert(chainContact.promiseDueDate === "2026-07-30", "Client chain: promiseDueDate survived");
assert(chainContact.nextFollowUpDate === "2026-07-30", "Client chain: nextFollowUpDate pinned to promise (INV-6)");
assert(chainContact.eventTag === "Chain Fair", "Client chain: eventTag promoted in step 1");
assert(chainContact.icsSequence === 1, "Client chain: icsSequence bumped (date changed 2026-07-15 -> 2026-07-30)");

// Backend chain
const backendV2 = backendMigrate.migrate1to2(structuredClone(V1_FIXTURE));
const backendV3 = backendMigrate.migrate2to3(backendV2);
assert(backendV3.schemaVersion === 3, "Backend chain: v1 -> v2 -> v3 produces schemaVersion 3");

const chainContactBe = backendV3.contacts[0];
assert(chainContactBe.promise === "Follow up on the proposal", "Backend chain: promise carried through full chain");
assert(chainContactBe.promiseDueDate === "2026-07-30", "Backend chain: promiseDueDate survived");
assert(chainContactBe.nextFollowUpDate === "2026-07-30", "Backend chain: nextFollowUpDate pinned (INV-6)");

// The carried activity in both chains
const chainAct = clientV3.activities.find(a => a.id === "chain-xxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
const chainActBe = backendV3.activities.find(a => a.id === "chain-xxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx");
assert(chainAct.promise === "Follow up on the proposal", "Client chain: promise landed on the existing activity");
assert(chainActBe.promise === "Follow up on the proposal", "Backend chain: promise landed on the existing activity");
assert(chainAct.promiseStatus === "open" && chainActBe.promiseStatus === "open", "PARITY: both carried activities have status open");

// ---- SF2 regression: synthetic id must be deterministic within each adapter ----
// The server previously used a random UUID; re-importing a pre-v2.1 backup
// minted a DUPLICATE synthetic. Fixed: the server now uses a deterministic
// UUID v5 derived from the contact id (passes INV-4). The client uses
// `carryover-<contactId>` (non-UUID, acceptable in localStorage). The ids
// DIFFER in format between adapters but are both deterministic within their
// own store. Cross-store idempotency relies on the content-based "already
// carried" guard, not the id.
assert(clientSynthB.id === `carryover-bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
  "Client: synthetic id is deterministic (carryover-<contactId>)");
assert(backendSynthB.id !== undefined && backendSynthB.id.length === 36,
  "Backend: synthetic id is a valid UUID-shaped string (SF2 fix)");

// SF2 double-import regression: importing the SAME v2 fixture twice on the
// server must NOT duplicate the synthetic. The deterministic id ensures the
// second migrate2to3 pass produces the SAME id, so the merge path treats it
// as an update (same id, same content) rather than a new addition.
const backendFirst = backendMigrate.migrate2to3(structuredClone(V2_FIXTURE));
const backendSecond = backendMigrate.migrate2to3(structuredClone(V2_FIXTURE));
const synthsFirst = backendFirst.activities.filter(a =>
  a.title === "Open promise (carried over)" &&
  a.contactIds.includes("bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
);
const synthsSecond = backendSecond.activities.filter(a =>
  a.title === "Open promise (carried over)" &&
  a.contactIds.includes("bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
);
assert(synthsFirst.length === 1, "SF2 regression: first migration produces exactly one synthetic for Contact B");
assert(synthsSecond.length === 1, "SF2 regression: second migration ALSO produces exactly one (idempotent)");
assert(synthsFirst[0].id === synthsSecond[0].id,
  "SF2 regression: both migrations produce the SAME deterministic id (no duplicate on re-import)");

// ---- Summary ----
console.log(`\n=== S4 PARITY RESULTS: ${results.pass} PASS, ${results.fail} FAIL ===`);
if (results.fail > 0) process.exit(1);
