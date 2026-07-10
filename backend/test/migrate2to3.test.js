// Pure-function tests for src/lib/migrate.js's migrate2to3 (backend-spec-
// v2.1.md section 4): field defaults, lossless carry-over (onto an existing
// eligible activity, or a synthetic one), idempotency, id-preservation, and
// the S3 icsSequence/calendarDirty bump on the projection recompute.
import test from "node:test";
import assert from "node:assert/strict";
import { migrate2to3, SCHEMA_VERSION_3 } from "../src/lib/migrate.js";

function contact(overrides = {}) {
  return {
    id: "contact-1", org: "Dallas Public Library", contactName: "Maria", jobTitle: "", email: "", phone: "",
    prong: "community", stage: "new", eventTag: "", lastContactDate: "2026-07-01",
    promise: "", promiseDueDate: null, nextFollowUpDate: "2026-07-20", nextActionText: "", assignee: "niko",
    notes: "", status: "active", archivedReason: "", archivedAt: null, sequenceId: null, sequenceStep: null,
    cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
    createdAt: "2026-06-01T00:00:00.000Z", lastModified: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function activity(overrides = {}) {
  return {
    id: "activity-1", contactIds: ["contact-1"], date: "2026-06-15", title: "Career fair booth", prong: "community",
    eventTag: "", deliverableCode: null, preEts: true, status: "completed", partnerTypes: [],
    reportParagraph: "", pasteTarget: "", quarterKey: "2026-Q3", assignee: "niko", source: "manual", notes: "",
    archivedAt: null, createdAt: "2026-06-15T00:00:00.000Z", lastModified: "2026-06-15T00:00:00.000Z",
    ...overrides,
  };
}

function file({ contacts = [], activities = [] } = {}) {
  return { schemaVersion: 2, contacts, activities };
}

test("migrate2to3: no-op for anything not at schemaVersion 2", () => {
  const v3File = { schemaVersion: 3, contacts: [{ id: "x" }], activities: [] };
  assert.deepEqual(migrate2to3(v3File), v3File);
  assert.equal(migrate2to3(null), null);
});

test("migrate2to3: field defaults on every activity (step 1)", () => {
  const result = migrate2to3(file({ activities: [activity({ id: "a1" })] }));
  const a = result.activities.find((x) => x.id === "a1");
  assert.equal(a.promise, "");
  assert.equal(a.promiseDueDate, null);
  assert.equal(a.promiseStatus, "none");
});

test("migrate2to3: bumps schemaVersion to 3", () => {
  const result = migrate2to3(file({}));
  assert.equal(result.schemaVersion, SCHEMA_VERSION_3);
  assert.equal(result.schemaVersion, 3);
});

test("migrate2to3: a contact with a promise and no activity at all -> synthetic carry-over activity", () => {
  const c = contact({ promise: "Send the flyer by Friday", promiseDueDate: "2026-07-25" });
  const result = migrate2to3(file({ contacts: [c], activities: [] }));

  assert.equal(result.activities.length, 1, "a synthetic activity must be minted");
  const synthetic = result.activities[0];
  assert.equal(synthetic.title, "Open promise (carried over)");
  assert.equal(synthetic.promise, "Send the flyer by Friday");
  assert.equal(synthetic.promiseDueDate, "2026-07-25");
  assert.equal(synthetic.promiseStatus, "open");
  assert.deepEqual(synthetic.contactIds, ["contact-1"]);

  // step 3: the projection reproduces the carried value exactly (lossless).
  const projectedContact = result.contacts.find((x) => x.id === "contact-1");
  assert.equal(projectedContact.promise, "Send the flyer by Friday");
  assert.equal(projectedContact.promiseDueDate, "2026-07-25");
  assert.equal(projectedContact.nextFollowUpDate, "2026-07-25", "INV-6: the promise due date IS the effective next follow-up");
});

test("migrate2to3: a contact with a promise and an eligible (promiseStatus='none') activity -> carried onto it, no synthetic", () => {
  const c = contact({ promise: "Owe them a call", promiseDueDate: "2026-08-01" });
  const eligible = activity({ id: "a-eligible", date: "2026-07-01", lastModified: "2026-07-01T00:00:00.000Z" });
  const result = migrate2to3(file({ contacts: [c], activities: [eligible] }));

  assert.equal(result.activities.length, 1, "no synthetic activity when an eligible one exists");
  const carried = result.activities[0];
  assert.equal(carried.id, "a-eligible", "the id-preserving path: the existing activity is mutated in place");
  assert.equal(carried.promise, "Owe them a call");
  assert.equal(carried.promiseDueDate, "2026-08-01");
  assert.equal(carried.promiseStatus, "open");

  const projectedContact = result.contacts.find((x) => x.id === "contact-1");
  assert.equal(projectedContact.promise, "Owe them a call");
});

test("migrate2to3: carry-over target selection picks the MOST RECENT eligible activity (date desc, lastModified desc)", () => {
  const c = contact({ promise: "Send the packet" });
  const older = activity({ id: "older", date: "2026-06-01", lastModified: "2026-06-01T00:00:00.000Z" });
  const newer = activity({ id: "newer", date: "2026-07-01", lastModified: "2026-07-01T00:00:00.000Z" });
  const result = migrate2to3(file({ contacts: [c], activities: [older, newer] }));

  const touched = result.activities.filter((a) => a.promiseStatus === "open");
  assert.equal(touched.length, 1);
  assert.equal(touched[0].id, "newer");
  const untouched = result.activities.find((a) => a.id === "older");
  assert.equal(untouched.promiseStatus, "none", "the non-selected candidate is left alone");
});

test("migrate2to3: only a non-archived, promiseStatus='none' activity is an eligible carry target", () => {
  const c = contact({ promise: "Send the packet" });
  const archived = activity({ id: "archived", date: "2026-07-05", archivedAt: "2026-07-06T00:00:00.000Z" });
  const alreadyHasPromise = activity({ id: "already-open", date: "2026-07-04", promise: "Different promise", promiseStatus: "open" });
  const result = migrate2to3(file({ contacts: [c], activities: [archived, alreadyHasPromise] }));

  // Neither existing activity is eligible, so a synthetic one is minted.
  assert.equal(result.activities.length, 3);
  const synthetic = result.activities.find((a) => a.title === "Open promise (carried over)");
  assert.ok(synthetic);
  assert.equal(synthetic.promise, "Send the packet");
});

test("migrate2to3 is idempotent (running the output through again is a no-op via the top gate)", () => {
  const c = contact({ promise: "Send the packet" });
  const once = migrate2to3(file({ contacts: [c], activities: [] }));
  const twice = migrate2to3(once); // once.schemaVersion is now 3, so this is a straight pass-through
  assert.deepEqual(once, twice);
});

test("migrate2to3: re-running the SAME v2 input twice does not duplicate the synthetic activity (the already-carried guard)", () => {
  const c = contact({ promise: "Send the packet", promiseDueDate: "2026-08-01" });
  const input = file({ contacts: [c], activities: [] });

  // Simulate re-migrating the same source data a second time (e.g. a second
  // import of the same old backup): feed the FIRST result's activities back
  // in as schemaVersion 2 raw material, but keep the ORIGINAL v2 contact
  // (still carrying the directly-set promise, exactly the shape a second
  // import of the same v1/v2 backup would produce).
  const first = migrate2to3(input);
  const secondInput = { schemaVersion: 2, contacts: [c], activities: first.activities.map((a) => ({ ...a })) };
  const second = migrate2to3(secondInput);

  const syntheticCount = second.activities.filter((a) => a.title === "Open promise (carried over)").length;
  assert.equal(syntheticCount, 1, "the already-carried guard must prevent a duplicate synthetic activity");
});

test("migrate2to3: preserves every activity and contact id", () => {
  const c = contact({ id: "keep-me", promise: "x" });
  const a = activity({ id: "keep-me-too", contactIds: ["keep-me"] });
  const result = migrate2to3(file({ contacts: [c], activities: [a] }));
  assert.ok(result.contacts.some((x) => x.id === "keep-me"));
  assert.ok(result.activities.some((x) => x.id === "keep-me-too"));
});

test("migrate2to3: an overdue carried promise moves nextFollowUpDate into the past (valid, visible, not silently clamped)", () => {
  const c = contact({ promise: "Overdue thing", promiseDueDate: "2020-01-01", nextFollowUpDate: "2026-07-20" });
  const result = migrate2to3(file({ contacts: [c], activities: [] }));
  const projected = result.contacts[0];
  assert.equal(projected.nextFollowUpDate, "2020-01-01");
  assert.equal(projected.icsSequence, 1, "the date changed, so icsSequence must bump (S3)");
  assert.equal(projected.calendarDirty, true);
});

test("migrate2to3: S3 - icsSequence/calendarDirty do NOT bump when the projected date matches the existing one", () => {
  const c = contact({ promise: "x", promiseDueDate: "2026-07-20", nextFollowUpDate: "2026-07-20", icsSequence: 2, calendarDirty: false });
  const result = migrate2to3(file({ contacts: [c], activities: [] }));
  const projected = result.contacts[0];
  assert.equal(projected.icsSequence, 2, "no change in date, no bump");
  assert.equal(projected.calendarDirty, false);
});

test("migrate2to3: a contact with no promise is untouched by the carry-over step", () => {
  const c = contact({ promise: "" });
  const result = migrate2to3(file({ contacts: [c], activities: [] }));
  assert.equal(result.activities.length, 0, "no synthetic activity minted for an empty promise");
  assert.equal(result.contacts[0].promise, "");
});

test("migrate2to3: multiple open activities on one contact project the soonest-due (tie-break)", () => {
  const c = contact({ promise: "", promiseDueDate: null }); // pre-v2.1 field, ignored once activities already carry their own
  const a1 = activity({ id: "a1", contactIds: ["contact-1"], promise: "Later one", promiseDueDate: "2026-09-01", promiseStatus: "open" });
  const a2 = activity({ id: "a2", contactIds: ["contact-1"], promise: "Sooner one", promiseDueDate: "2026-07-15", promiseStatus: "open" });
  const result = migrate2to3(file({ contacts: [c], activities: [a1, a2] }));
  const projected = result.contacts[0];
  assert.equal(projected.promise, "Sooner one");
  assert.equal(projected.promiseDueDate, "2026-07-15");
});
