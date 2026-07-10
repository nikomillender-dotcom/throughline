// v2.1 store-layer verification: pure Node, no browser/Puppeteer needed.
// Exercises the promise-projection model directly against the REAL adapter
// module (localStorageDataStore.js) and the REAL migration module
// (migrate.js) with minimal browser-API shims (localStorage/window/document/
// Blob/URL), so this is testing the actual shipped logic, not a re-implementation.
//
// Covers (per the Manager's v2.1 build mandate):
//   - migrate2to3 idempotency + carry-over fixtures (synthetic + carried-onto
//     an existing activity + already-migrated no-op + overdue carry)
//   - import re-projection (Frederick BLOCKER B1) with a two-file merge fixture
//   - the promise projection tie-break + multi-partner fan-out
//   - stage-seed rank derivation (D2)
//   - the "one writer" rule (saveContact can never set contact.promise)
//   - updateActivityPromise + INV-9 coercion (S7)
//   - archive/restore/delete reprojection
//
// Run: node verification/verify_v2_1_store.js

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) {
    results.pass += 1;
    console.log("PASS:", msg);
  } else {
    results.fail += 1;
    console.error("FAIL:", msg);
  }
}

// ---- Minimal browser-API shims. Node 24 already provides navigator, Blob,
// and URL.createObjectURL as real globals; only localStorage/window/document
// are missing and need a shim here. ----
const backingStore = new Map();
global.localStorage = {
  getItem: (k) => (backingStore.has(k) ? backingStore.get(k) : null),
  setItem: (k, v) => backingStore.set(k, String(v)),
  removeItem: (k) => backingStore.delete(k),
};
global.window = { addEventListener() {}, removeEventListener() {} };
global.document = {
  createElement: () => ({ click() {}, remove() {}, style: {}, set href(_v) {}, set download(_v) {} }),
  body: { appendChild() {}, firstChild: null, insertBefore() {} },
};

const BASE = "file:///C:/Users/meowr/throughline-wt/v21-frontend/src/store/";
const { LocalStorageDataStore } = await import(BASE + "localStorageDataStore.js");
const { migrate2to3, needsMigration, needsMigration2to3, projectPromise } = await import(BASE + "migrate.js");
const { coercePromiseFields, validateActivity, emptyContactDraft, emptyActivityDraft } = await import(BASE + "validators.js");
const { computeSupportRank, STAGE_SEED_POINTS, RANK_THRESHOLDS } = await import(BASE + "supportRank.js");

function freshStore() {
  backingStore.clear();
  return new LocalStorageDataStore();
}

// ============================================================
// 1. migrate2to3 idempotency + carry-over fixtures
// ============================================================
{
  const v2Contact = (overrides) => ({
    id: "c1",
    org: "Dallas Public Library",
    contactName: "Maria Santos",
    jobTitle: "",
    email: "",
    phone: "",
    prong: "community",
    stage: "warming",
    eventTag: "",
    lastContactDate: "2026-06-20",
    promise: "Send the brochure",
    promiseDueDate: "2026-07-01",
    nextFollowUpDate: "2026-07-15",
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
    createdAt: "2026-06-15T12:00:00.000Z",
    lastModified: "2026-06-20T10:00:00.000Z",
    ...overrides,
  });

  // 1a: promise + NO activities -> synthetic activity created.
  {
    const state = {
      app: "throughline",
      schemaVersion: 2,
      settings: { schemaVersion: 2 },
      contacts: [v2Contact()],
      activities: [],
    };
    const out = migrate2to3(state);
    assert(out.schemaVersion === 3 && out.settings.schemaVersion === 3, "1a: schemaVersion bumped to 3");
    assert(out.activities.length === 1, "1a: exactly one synthetic activity created");
    const synth = out.activities[0];
    assert(synth.promiseStatus === "open" && synth.promise === "Send the brochure", "1a: synthetic carries the promise text open");
    assert(synth.title === "Open promise (carried over)", "1a: synthetic title matches the S4-pinned text");
    assert(synth.status === "groundwork" && synth.source === "manual", "1a: synthetic status/source match spec");
    assert(out.contacts[0].promise === "Send the brochure" && out.contacts[0].promiseDueDate === "2026-07-01", "1a: projection reproduces the carried contact fields losslessly");
  }

  // 1b: promise + a recent non-archived promiseStatus:"none" activity -> carried ONTO it, no synthetic.
  {
    const state = {
      app: "throughline",
      schemaVersion: 2,
      settings: { schemaVersion: 2 },
      contacts: [v2Contact()],
      activities: [
        { id: "a1", contactIds: ["c1"], date: "2026-06-20", title: "Talked at the library", prong: "community", status: "completed", source: "manual", notes: "", archivedAt: null, lastModified: "2026-06-20T10:00:00.000Z", createdAt: "2026-06-20T10:00:00.000Z" },
      ],
    };
    const out = migrate2to3(state);
    assert(out.activities.length === 1, "1b: no synthetic minted, existing slot reused");
    assert(out.activities[0].promiseStatus === "open" && out.activities[0].promise === "Send the brochure", "1b: promise carried onto the existing activity");
    assert(out.contacts[0].promise === "Send the brochure", "1b: projection matches after carry-onto-existing");
  }

  // 1c: idempotency, re-running on already-migrated state is a no-op.
  {
    const state = {
      app: "throughline", schemaVersion: 2, settings: { schemaVersion: 2 },
      contacts: [v2Contact()], activities: [],
    };
    const once = migrate2to3(state);
    assert(needsMigration2to3(once) === false, "1c: needsMigration2to3 is false after one pass");
    const twice = migrate2to3(once);
    assert(twice.activities.length === once.activities.length, "1c: re-running mints no duplicate synthetic activity");
    assert(JSON.stringify(twice.contacts) === JSON.stringify(once.contacts), "1c: re-running does not change contacts");
  }

  // 1d: overdue carried promise pins nextFollowUpDate into the past + bumps icsSequence/calendarDirty.
  {
    const state = {
      app: "throughline", schemaVersion: 2, settings: { schemaVersion: 2 },
      contacts: [v2Contact({ promiseDueDate: "2026-01-01", nextFollowUpDate: "2026-07-15", icsSequence: 3, calendarDirty: false })],
      activities: [],
    };
    const out = migrate2to3(state);
    assert(out.contacts[0].nextFollowUpDate === "2026-01-01", "1d: overdue carried promiseDueDate pins nextFollowUpDate (INV-6), even into the past");
    assert(out.contacts[0].icsSequence === 4, "1d: icsSequence bumped once (Frederick S3)");
    assert(out.contacts[0].calendarDirty === true, "1d: calendarDirty set (Frederick S3)");
  }

  // 1e: no promise -> untouched, no synthetic.
  {
    const state = {
      app: "throughline", schemaVersion: 2, settings: { schemaVersion: 2 },
      contacts: [v2Contact({ promise: "", promiseDueDate: null })],
      activities: [],
    };
    const out = migrate2to3(state);
    assert(out.activities.length === 0, "1e: no promise -> no synthetic activity minted");
    assert(out.contacts[0].promise === "", "1e: promise-less contact stays promise-less");
  }

  // 1f: REGRESSION (self-caught bug, fixed before handoff): needsMigration
  // used to be an exact-equality check (schemaVersion !== 2), which was
  // permanently true for an already-migrated v3 store, re-triggering the
  // "one-time" premigration snapshot write AND calling migrate1to2 on v3
  // data (which forcibly resets schemaVersion back to 2) on EVERY boot.
  // Fixed to a threshold check (< 2 / < 3). Pinning both directions here.
  {
    const v3Shape = { schemaVersion: 3, settings: { schemaVersion: 3 } };
    assert(needsMigration(v3Shape) === false, "1f: an already-v3 store does NOT need the 1->2 step (the exact bug this regression pins)");
    assert(needsMigration2to3(v3Shape) === false, "1f: an already-v3 store does NOT need the 2->3 step");
    const v2Shape = { schemaVersion: 2, settings: { schemaVersion: 2 } };
    assert(needsMigration(v2Shape) === false, "1f: a genuine v2 store does NOT need the 1->2 step (already there)");
    assert(needsMigration2to3(v2Shape) === true, "1f: a genuine v2 store DOES need the 2->3 step");
    const v1Shape = { schemaVersion: 1, settings: { schemaVersion: 1 } };
    assert(needsMigration(v1Shape) === true, "1f: a genuine v1 store needs the 1->2 step");
    assert(needsMigration2to3(v1Shape) === true, "1f: a genuine v1 store also needs the 2->3 step (chained)");
  }
}

// ============================================================
// 1g. Full double-boot regression: seed a v1 store, boot it (init() runs the
// full 1->2->3 chain, writes the premigration snapshot ONCE), then boot a
// SECOND adapter instance against the SAME backing localStorage (simulating
// a page reload). The premigration snapshot must be BYTE-IDENTICAL across
// both boots (never rewritten on an already-v3 store), and the second
// boot's resulting store must still read schemaVersion 3 (never regressed
// back to 2 by an erroneous migrate1to2 re-run).
// ============================================================
{
  backingStore.clear();
  const v1Seed = {
    app: "throughline",
    schemaVersion: 1,
    settings: { schemaVersion: 1, currentUser: "niko", cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 }, alarmTime: "09:00", timezone: "America/Chicago", onboardedAt: "2026-01-01T00:00:00.000Z", reviewDay: "MO" },
    contacts: [{
      id: "c1", org: "Region 10 ESC", contactName: "Pat Diaz", email: "", phone: "",
      prong: "school", stage: "warming", lastContactDate: "2026-06-01",
      promise: "Send the flyer", promiseDueDate: null, nextFollowUpDate: "2026-07-15",
      nextActionText: "", assignee: "niko", notes: "", status: "active", archivedReason: "", archivedAt: null,
      sequenceId: null, sequenceStep: null, cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
      createdAt: "2026-06-01T00:00:00.000Z", lastModified: "2026-06-01T00:00:00.000Z",
    }],
    activities: [],
  };
  backingStore.set("throughline:v1:store", JSON.stringify(v1Seed));

  const storeBoot1 = new LocalStorageDataStore();
  await storeBoot1.init();
  const premigrationAfterBoot1 = backingStore.get("throughline:premigration:v1");
  const stateAfterBoot1 = JSON.parse(backingStore.get("throughline:v1:store"));
  assert(stateAfterBoot1.schemaVersion === 3, "1g: first boot chains all the way to schemaVersion 3");
  assert(!!premigrationAfterBoot1, "1g: first boot writes the premigration snapshot");

  const storeBoot2 = new LocalStorageDataStore();
  await storeBoot2.init();
  const premigrationAfterBoot2 = backingStore.get("throughline:premigration:v1");
  const stateAfterBoot2 = JSON.parse(backingStore.get("throughline:v1:store"));
  assert(premigrationAfterBoot2 === premigrationAfterBoot1, "1g (THE regression): the premigration snapshot is BYTE-IDENTICAL after a second boot, never rewritten");
  assert(stateAfterBoot2.schemaVersion === 3, "1g (THE regression): the second boot does NOT regress schemaVersion back to 2");
  const carriedContact = stateAfterBoot2.contacts.find((c) => c.id === "c1");
  assert(carriedContact.promise === "Send the flyer", "1g: the carried promise survives both boots unchanged");
  const synthCountAfterBoot2 = stateAfterBoot2.activities.filter((a) => a.title === "Open promise (carried over)").length;
  assert(synthCountAfterBoot2 === 1, `1g: exactly ONE synthetic carry-over activity exists after two boots, no duplicate minted (got ${synthCountAfterBoot2})`);
}

// ============================================================
// 2. Live adapter: init() migration chain, one-writer rule, saveActivity
//    projection, updateActivityPromise, archive/restore/delete reprojection
// ============================================================
{
  const store = freshStore();
  await store.init();
  assert(store.initialized === true, "2: init() resolves and flips initialized");

  const contact = await store.saveContact(emptyContactDraft({
    org: "Fort Worth ISD", contactName: "James Johnson", prong: "school", stage: "warming",
    nextFollowUpDate: "2026-08-01",
  }));
  assert(contact.promise === "" && contact.promiseDueDate === null, "2: brand-new contact starts with no open promise");

  // One-writer rule: saveContact can never set promise directly, even if asked to.
  const sneaky = await store.saveContact({ ...contact, promise: "should never stick", promiseDueDate: "2026-01-01" });
  assert(sneaky.promise === "" && sneaky.promiseDueDate === null, "2: saveContact ignores promise/promiseDueDate on input (one-writer rule)");

  // saveActivity with a promise projects onto the contact + pins nextFollowUpDate (INV-6).
  const act1 = await store.saveActivity(emptyActivityDraft({
    contactIds: [contact.id], date: "2026-07-01", title: "First call", prong: "school",
    promise: "Send the intern packet", promiseDueDate: "2026-07-10", promiseStatus: "open",
  }));
  assert(act1.promiseStatus === "open", "2: saveActivity stores promiseStatus open for non-empty promise");
  let c2 = await store.getContact(contact.id);
  assert(c2.promise === "Send the intern packet" && c2.promiseDueDate === "2026-07-10", "2: projection picks up the new open promise");
  assert(c2.nextFollowUpDate === "2026-07-10", "2: INV-6, promiseDueDate becomes the effective nextFollowUpDate");
  assert(c2.icsSequence === (contact.icsSequence || 0) + 1, "2: icsSequence bumped when the reconciled date changed");

  // A second, later-due open promise on another activity: soonest-due should win.
  const act2 = await store.saveActivity(emptyActivityDraft({
    contactIds: [contact.id], date: "2026-07-05", title: "Second call", prong: "school",
    promise: "Send the flyer too", promiseDueDate: "2026-09-01", promiseStatus: "open",
  }));
  let c3 = await store.getContact(contact.id);
  assert(c3.promise === "Send the intern packet", "2: two opens, soonest-due (act1) still wins the projection");

  // "It's a new promise": both stay open (no clear). Now test "It replaces": clear act1, act2 should win.
  const cleared = await store.updateActivityPromise(act1.id, act1.promise, act1.promiseDueDate, "cleared");
  assert(cleared.promiseStatus === "cleared", "2: updateActivityPromise sets status to cleared");
  let c4 = await store.getContact(contact.id);
  assert(c4.promise === "Send the flyer too" && c4.promiseDueDate === "2026-09-01", "2: after clearing act1, projection falls through to act2");

  // INV-9 (S7): emptying the promise text forces status none + date null, even if the caller passes a status.
  const emptied = await store.updateActivityPromise(act2.id, "", "2026-09-01", "kept");
  assert(emptied.promise === "" && emptied.promiseDueDate === null && emptied.promiseStatus === "none", "2: S7, emptying promise text forces status=none + date=null regardless of requested status");
  let c5 = await store.getContact(contact.id);
  assert(c5.promise === "", "2: projection clears once the last open promise is emptied");

  // coercePromiseFields direct unit checks (INV-9 both directions).
  assert(JSON.stringify(coercePromiseFields("", "2026-01-01", "open")) === JSON.stringify({ promise: "", promiseDueDate: null, promiseStatus: "none" }), "2: coercePromiseFields forces none/null on empty text even with a date+status supplied");
  assert(coercePromiseFields("Call back", null, "none").promiseStatus === "open", "2: coercePromiseFields never leaves non-empty text at status none");

  // validateActivity rejects a raw INV-9-inconsistent record (defense in depth beyond coercion).
  const badRecord = { ...emptyActivityDraft({ contactIds: [contact.id], date: "2026-07-01", title: "x", prong: "school" }), promise: "", promiseStatus: "open" };
  const problems = validateActivity(badRecord);
  assert(problems.some((p) => p.includes("INV-9")), "2: validateActivity rejects promise=\"\" with promiseStatus!=\"none\"");

  // archive/restore/delete reprojection.
  const act3 = await store.saveActivity(emptyActivityDraft({
    contactIds: [contact.id], date: "2026-07-20", title: "Third call", prong: "school",
    promise: "Loop back after August", promiseDueDate: "2026-08-15", promiseStatus: "open",
  }));
  let c6 = await store.getContact(contact.id);
  assert(c6.promise === "Loop back after August", "2: projection picks up the third activity's promise");
  await store.archiveActivity(act3.id);
  let c7 = await store.getContact(contact.id);
  assert(c7.promise === "", "2: archiving the sole open-promise activity clears the projection (archived open promises leave it)");
  await store.restoreActivity(act3.id);
  let c8 = await store.getContact(contact.id);
  assert(c8.promise === "Loop back after August", "2: restoring the activity brings the open promise back");
  await store.deleteActivity(act3.id);
  let c9 = await store.getContact(contact.id);
  assert(c9.promise === "", "2: hard-deleting the sole open-promise activity clears the projection");
}

// ============================================================
// 3. Multi-partner promise fan-out: one activity, two partners, both project.
// ============================================================
{
  const store = freshStore();
  await store.init();
  const p1 = await store.saveContact(emptyContactDraft({ org: "Org A", prong: "community", stage: "new", nextFollowUpDate: "2026-08-01" }));
  const p2 = await store.saveContact(emptyContactDraft({ org: "Org B", prong: "community", stage: "new", nextFollowUpDate: "2026-08-01" }));
  await store.saveActivity(emptyActivityDraft({
    contactIds: [p1.id, p2.id], date: "2026-07-01", title: "Joint meeting", prong: "community",
    promise: "Send the shared flyer", promiseDueDate: "2026-07-20", promiseStatus: "open",
  }));
  const c1 = await store.getContact(p1.id);
  const c2 = await store.getContact(p2.id);
  assert(c1.promise === "Send the shared flyer" && c2.promise === "Send the shared flyer", "3: a multi-partner activity's promise projects onto EVERY attached partner");
}

// ============================================================
// 4. Frederick BLOCKER B1: importAll must re-project after the merge.
// ============================================================
{
  const store = freshStore();
  await store.init();
  const contact = await store.saveContact(emptyContactDraft({
    org: "Dallas Public Library", contactName: "Maria Santos", prong: "community", stage: "warming",
    nextFollowUpDate: "2026-08-01",
  }));
  const localActivity = await store.saveActivity(emptyActivityDraft({
    contactIds: [contact.id], date: "2026-07-01", title: "Local call", prong: "community",
    promise: "Send the brochure", promiseDueDate: "2026-08-01", promiseStatus: "open",
  }));
  const beforeImport = await store.getContact(contact.id);
  assert(beforeImport.promise === "Send the brochure" && beforeImport.promiseDueDate === "2026-08-01", "4: local state has the local open promise before import");

  // Simulate Lokeya's export: SAME contact (older lastModified so local wins
  // the ordinary contact fields), but carries a NEW activity with a SOONER
  // open promise. Per contract, contact.promise must end up reflecting the
  // MERGED activity set (the sooner one), not whatever ordinary-field merge
  // would have applied (it would not even touch promise now, since promise
  // is excluded from CONTACT_DIFF_FIELDS -- the point of this test is that
  // the projection recompute is what fixes it, not the field merge).
  const incomingFile = {
    app: "throughline",
    schemaVersion: 3,
    exportedAt: "2026-07-05T00:00:00.000Z",
    settings: { schemaVersion: 3, userName: "Lokeya", lastBackupAt: null, lastSyncAt: null, cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 }, alarmTime: "09:00", timezone: "America/Chicago", onboardedAt: null, reviewDay: "MO" },
    contacts: [{ ...beforeImport, lastModified: "2026-06-01T00:00:00.000Z" }], // older -> local wins ordinary fields
    activities: [
      { ...localActivity }, // unchanged copy of the same local activity
      {
        id: "lokeya-act-1", contactIds: [contact.id], date: "2026-07-04", title: "Lokeya's call", prong: "community",
        eventTag: "", deliverableCode: null, preEts: false, status: "completed", partnerTypes: [], reportParagraph: "",
        pasteTarget: "", quarterKey: "", assignee: "niko", source: "manual", notes: "",
        promise: "Send the sooner update", promiseDueDate: "2026-07-15", promiseStatus: "open", // SOONER than 2026-08-01
        archivedAt: null, createdAt: "2026-07-04T00:00:00.000Z", lastModified: "2026-07-04T00:00:00.000Z",
      },
    ],
    sequences: [], weeklyThree: [],
  };

  const mergeResult = await store.importAll(incomingFile);
  assert(Array.isArray(mergeResult.added) && mergeResult.added.some((r) => r.id === "lokeya-act-1"), "4: the new activity is reported as added");
  const afterImport = await store.getContact(contact.id);
  assert(afterImport.promise === "Send the sooner update", "4 (BLOCKER B1): contact.promise reflects the SOONER merged-in promise after import, not the stale local one");
  assert(afterImport.promiseDueDate === "2026-07-15", "4 (BLOCKER B1): promiseDueDate matches the sooner promise");
  assert(afterImport.nextFollowUpDate === "2026-07-15", "4 (BLOCKER B1): nextFollowUpDate reconciled to the sooner promise date (INV-6) in the SAME import transaction");
  assert(afterImport.icsSequence > beforeImport.icsSequence, "4 (BLOCKER B1): icsSequence bumped so an already-subscribed calendar re-emits (Frederick S3 pairing)");
}

// ============================================================
// 5. Stage-seed rank derivation (D2).
// ============================================================
{
  const settings = { cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 } };
  const today = "2026-07-09";
  const stageExpectedRank = { new: "E", warming: "D", established: "B", dormant: "D" };
  for (const stage of Object.keys(stageExpectedRank)) {
    const contact = { stage, cadenceOverrideDays: null, lastContactDate: null, createdAt: today };
    const { rank, pointsInRank } = computeSupportRank(contact, [], settings, today);
    assert(rank === stageExpectedRank[stage], `5: a freshly-declared ${stage} partner with zero history seeds to rank ${stageExpectedRank[stage]} (got ${rank})`);
    if (stage === "established") {
      assert(pointsInRank === 0, "5: established seed lands EXACTLY on the B threshold, 0/100 bar (W2, not a bug)");
    }
  }
  assert(STAGE_SEED_POINTS.established === RANK_THRESHOLDS.B, "5: STAGE_SEED_POINTS.established equals RANK_THRESHOLDS.B exactly (the W2 empty-bar case)");

  // A touch above the seed climbs further, never resets.
  const est = { stage: "established", cadenceOverrideDays: null, lastContactDate: today, createdAt: today };
  const withTouch = computeSupportRank(est, [{ date: today }], settings, today);
  assert(withTouch.pointsInRank === 40, "5: the first interaction is always on-time (+25+15=40) above the seed");
}

// ============================================================
// 6. deleteContact scrub does not corrupt other partners' projections.
// ============================================================
{
  const store = freshStore();
  await store.init();
  const p1 = await store.saveContact(emptyContactDraft({ org: "Org A", prong: "community", stage: "new", nextFollowUpDate: "2026-08-01" }));
  const p2 = await store.saveContact(emptyContactDraft({ org: "Org B", prong: "community", stage: "new", nextFollowUpDate: "2026-08-01" }));
  await store.saveActivity(emptyActivityDraft({
    contactIds: [p1.id, p2.id], date: "2026-07-01", title: "Joint meeting", prong: "community",
    promise: "Shared promise", promiseDueDate: "2026-07-20", promiseStatus: "open",
  }));
  await store.deleteContact(p1.id, { deleteOrphanedActivities: false });
  const c2 = await store.getContact(p2.id);
  assert(c2.promise === "Shared promise", "6: deleting one partner off a shared activity leaves the OTHER partner's projection intact");
}

console.log(`\n${results.pass} passed, ${results.fail} failed.`);
process.exit(results.fail > 0 ? 1 : 0);
