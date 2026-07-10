// Pure-function tests for src/lib/promiseRules.js and the INV-9 helpers in
// src/lib/validators.js (backend-spec-v2.1.md sections 3, 4, 6). These pin
// the S4 "byte-identical" pieces (the carry-over target selection sort and
// the projection tie-break) directly against the pure functions, independent
// of the HTTP/DB layer.
import test from "node:test";
import assert from "node:assert/strict";
import {
  pickMostRecentNonePromiseActivity,
  pickOpenPromiseProjection,
  buildSyntheticCarryOverActivity,
} from "../src/lib/promiseRules.js";
import { enforceInv9, validatePromiseTriplet, PROMISE_STATUSES } from "../src/lib/validators.js";
import { bumpIfChanged } from "../src/lib/calendarSequence.js";

test("pickMostRecentNonePromiseActivity: empty/absent input returns null", () => {
  assert.equal(pickMostRecentNonePromiseActivity([]), null);
  assert.equal(pickMostRecentNonePromiseActivity(null), null);
  assert.equal(pickMostRecentNonePromiseActivity(undefined), null);
});

test("pickMostRecentNonePromiseActivity: sorts by date DESC, then lastModified DESC", () => {
  const older = { id: "a", date: "2026-06-01", lastModified: "2026-06-01T00:00:00.000Z" };
  const newer = { id: "b", date: "2026-07-01", lastModified: "2026-07-01T00:00:00.000Z" };
  const tieDateOlderLm = { id: "c", date: "2026-07-01", lastModified: "2026-06-15T00:00:00.000Z" };
  const tieDateNewerLm = { id: "d", date: "2026-07-01", lastModified: "2026-07-15T00:00:00.000Z" };

  assert.equal(pickMostRecentNonePromiseActivity([older, newer]).id, "b", "later date wins");
  assert.equal(
    pickMostRecentNonePromiseActivity([tieDateOlderLm, tieDateNewerLm]).id,
    "d",
    "same date -> later lastModified wins"
  );
});

test("pickOpenPromiseProjection: empty/absent input returns null", () => {
  assert.equal(pickOpenPromiseProjection([]), null);
  assert.equal(pickOpenPromiseProjection(null), null);
});

test("pickOpenPromiseProjection: soonest-due (ASC) wins; null promiseDueDate sorts LAST", () => {
  const soon = { id: "soon", promiseDueDate: "2026-07-10", date: "2026-07-01" };
  const later = { id: "later", promiseDueDate: "2026-08-01", date: "2026-07-01" };
  const noDate = { id: "none", promiseDueDate: null, date: "2026-07-20" };

  assert.equal(pickOpenPromiseProjection([later, soon]).id, "soon");
  assert.equal(pickOpenPromiseProjection([noDate, soon]).id, "soon", "a dated promise always beats a dateless one");
  assert.equal(pickOpenPromiseProjection([noDate]).id, "none", "a lone dateless promise still projects");
});

test("pickOpenPromiseProjection: ties on promiseDueDate -> latest activity date wins (INV-9)", () => {
  const a = { id: "a", promiseDueDate: "2026-07-10", date: "2026-06-01" };
  const b = { id: "b", promiseDueDate: "2026-07-10", date: "2026-07-05" };
  assert.equal(pickOpenPromiseProjection([a, b]).id, "b", "same due date -> the more recently made promise wins");
});

test("pickOpenPromiseProjection: ties with both dateless -> latest activity date wins", () => {
  const a = { id: "a", promiseDueDate: null, date: "2026-06-01" };
  const b = { id: "b", promiseDueDate: null, date: "2026-07-05" };
  assert.equal(pickOpenPromiseProjection([a, b]).id, "b");
});

test("buildSyntheticCarryOverActivity: field-for-field shape per section 4 step 2", () => {
  let counter = 0;
  const newId = () => `synthetic-${++counter}`;
  const nowISO = () => "2026-07-10T12:00:00.000Z";
  const quarterKeyFor = () => "2026-Q4";

  const contact = { id: "contact-1", prong: "community", assignee: "lokeya", promise: "Send the flyer", promiseDueDate: "2026-08-01", lastContactDate: "2026-07-01" };
  const synthetic = buildSyntheticCarryOverActivity({ contact, today: "2026-07-10", newId, nowISO, quarterKeyFor });

  assert.equal(synthetic.id, "synthetic-1");
  assert.deepEqual(synthetic.contactIds, ["contact-1"]);
  assert.equal(synthetic.date, "2026-07-01", "uses lastContactDate when present");
  assert.equal(synthetic.title, "Open promise (carried over)");
  assert.equal(synthetic.prong, "community");
  assert.equal(synthetic.eventTag, "");
  assert.equal(synthetic.deliverableCode, null);
  assert.equal(synthetic.preEts, false);
  assert.equal(synthetic.status, "groundwork");
  assert.deepEqual(synthetic.partnerTypes, []);
  assert.equal(synthetic.source, "manual");
  assert.equal(synthetic.notes, "");
  assert.equal(synthetic.promise, "Send the flyer");
  assert.equal(synthetic.promiseDueDate, "2026-08-01");
  assert.equal(synthetic.promiseStatus, "open");
  assert.equal(synthetic.archivedAt, null);
  assert.equal(synthetic.assignee, "lokeya");
  assert.equal(synthetic.createdAt, "2026-07-10T12:00:00.000Z");
  assert.equal(synthetic.lastModified, "2026-07-10T12:00:00.000Z");
});

test("buildSyntheticCarryOverActivity: falls back to today when lastContactDate is null", () => {
  const newId = () => "id";
  const nowISO = () => "2026-07-10T12:00:00.000Z";
  const quarterKeyFor = (d) => `derived-from-${d}`;
  const contact = { id: "c", prong: "school", promise: "x", promiseDueDate: null, lastContactDate: null };
  const synthetic = buildSyntheticCarryOverActivity({ contact, today: "2026-07-10", newId, nowISO, quarterKeyFor });
  assert.equal(synthetic.date, "2026-07-10");
  assert.equal(synthetic.assignee, "niko", "defaults to niko when the contact has no assignee");
});

// ---- enforceInv9 (S7) ----

test("enforceInv9: emptying the promise text ALWAYS forces status=none, dueDate=null", () => {
  const result = enforceInv9({ promise: "", promiseStatus: "open", promiseDueDate: "2026-07-20" });
  assert.deepEqual(result, { promise: "", promiseStatus: "none", promiseDueDate: null });
});

test("enforceInv9: absent promise is treated as empty", () => {
  const result = enforceInv9({ promiseStatus: "kept" });
  assert.equal(result.promise, "");
  assert.equal(result.promiseStatus, "none");
  assert.equal(result.promiseDueDate, null);
});

test("enforceInv9: non-empty promise with status='none' (or absent) defaults to 'open'", () => {
  assert.equal(enforceInv9({ promise: "Call back Friday", promiseStatus: "none" }).promiseStatus, "open");
  assert.equal(enforceInv9({ promise: "Call back Friday" }).promiseStatus, "open");
});

test("enforceInv9: non-empty promise with an explicit real status is left alone", () => {
  assert.equal(enforceInv9({ promise: "x", promiseStatus: "kept" }).promiseStatus, "kept");
  assert.equal(enforceInv9({ promise: "x", promiseStatus: "cleared" }).promiseStatus, "cleared");
});

test("enforceInv9 is idempotent", () => {
  const once = enforceInv9({ promise: "Reach out", promiseStatus: "none", promiseDueDate: "2026-08-01" });
  const twice = enforceInv9(once);
  assert.deepEqual(once, twice);
});

// ---- validatePromiseTriplet ----

test("validatePromiseTriplet: absent fields are valid (default downstream)", () => {
  assert.deepEqual(validatePromiseTriplet({}), []);
});

test("validatePromiseTriplet: promise over 280 chars is rejected", () => {
  const problems = validatePromiseTriplet({ promise: "x".repeat(281), promiseStatus: "open" });
  assert.ok(problems.some((p) => p.includes("280")));
});

test("validatePromiseTriplet: an unknown promiseStatus is rejected", () => {
  const problems = validatePromiseTriplet({ promise: "", promiseStatus: "pending" });
  assert.ok(problems.some((p) => p.includes("promiseStatus must be one of")));
});

test("validatePromiseTriplet: INV-9 violations are caught (defense in depth)", () => {
  const nonEmptyNone = validatePromiseTriplet({ promise: "Owe them a call", promiseStatus: "none" });
  assert.ok(nonEmptyNone.some((p) => p.includes("INV-9")));

  const emptyOpen = validatePromiseTriplet({ promise: "", promiseStatus: "open" });
  assert.ok(emptyOpen.some((p) => p.includes("INV-9")));
});

test("validatePromiseTriplet: a well-formed, INV-9-consistent triplet is accepted", () => {
  assert.deepEqual(validatePromiseTriplet({ promise: "Send the packet", promiseStatus: "open", promiseDueDate: "2026-08-01" }), []);
  assert.deepEqual(validatePromiseTriplet({ promise: "", promiseStatus: "none", promiseDueDate: null }), []);
});

test("PROMISE_STATUSES is the exact closed set from the contract", () => {
  assert.deepEqual(PROMISE_STATUSES, ["none", "open", "kept", "cleared"]);
});

// ---- bumpIfChanged (S3) ----

test("bumpIfChanged: no bump when the date is unchanged", () => {
  const result = bumpIfChanged("2026-07-20", 3, "2026-07-20");
  assert.equal(result.changed, false);
  assert.equal(result.icsSequence, 3);
});

test("bumpIfChanged: bumps icsSequence and sets calendarDirty when the date changes", () => {
  const result = bumpIfChanged("2026-07-20", 3, "2026-08-01");
  assert.equal(result.changed, true);
  assert.equal(result.icsSequence, 4);
  assert.equal(result.calendarDirty, true);
});

test("bumpIfChanged: treats a missing/zero prior sequence as 0", () => {
  const result = bumpIfChanged(null, undefined, "2026-08-01");
  assert.equal(result.icsSequence, 1);
});
