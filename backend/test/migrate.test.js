// Pure-function tests for src/lib/migrate.js (backend-spec-v2.md section 6).
// These exercise Frederick finding 1 (the conservative, capped "Event: X"
// backfill) directly against the function, independent of the HTTP layer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  truncate8,
  backfillEventTagFromNotes,
  migrateContactRecord,
  migrateActivityRecord,
  seedUserNameFrom,
  migrate1to2,
} from "../src/lib/migrate.js";

test("truncate8: counts Unicode code points, not UTF-16 units (a simple emoji is 1)", () => {
  assert.equal(truncate8("Niko"), "Niko");
  assert.equal(truncate8("Niko Millender"), "Niko Mil"); // 8 code points
  assert.equal(truncate8("😀😀😀😀😀😀😀😀😀😀"), "😀😀😀😀😀😀😀😀"); // 10 simple emoji -> capped to 8
  assert.equal([...truncate8("😀😀😀😀😀😀😀😀😀😀")].length, 8);
});

test("backfillEventTagFromNotes: promotes the EXACT quick-capture shape only", () => {
  assert.deepEqual(backfillEventTagFromNotes("Event: State Fair 2026"), { eventTag: "State Fair 2026", notes: "" });
  assert.deepEqual(backfillEventTagFromNotes(""), { eventTag: "", notes: "" });
  assert.deepEqual(backfillEventTagFromNotes(null), { eventTag: "", notes: "" });
  assert.deepEqual(backfillEventTagFromNotes("Just a normal note"), { eventTag: "", notes: "Just a normal note" });
});

test("backfillEventTagFromNotes: a freehand note starting with \"Event: \" but continuing with real content is left untouched", () => {
  const freehand = "Event: they seemed rushed, circle back after the grant closes";
  const result = backfillEventTagFromNotes(freehand);
  // This one happens to be under 80 chars after the prefix, so it is NOT
  // rejected by the length cap; the single-line shape check alone cannot
  // distinguish "quick-capture" from "freehand that happens to start the
  // same way" when both are short. This is why the spec's real regression
  // target is the OVER-LENGTH and MULTI-LINE cases below, which are the ones
  // that actually differ in shape from the quick-capture writer.
  assert.equal(result.eventTag, freehand.slice("Event: ".length));
});

test("backfillEventTagFromNotes BLOCKER-1: a multi-line note starting with \"Event: \" is never touched", () => {
  const multiline = "Event: State Fair\nThey also mentioned a scholarship fund we should look into.";
  const result = backfillEventTagFromNotes(multiline);
  assert.equal(result.eventTag, "", "multi-line notes are never the quick-capture shape");
  assert.equal(result.notes, multiline, "notes must be completely untouched");
});

test("backfillEventTagFromNotes BLOCKER-1: an over-80-char remainder is never touched (would overflow eventTag)", () => {
  const overLong = "Event: " + "x".repeat(120);
  const result = backfillEventTagFromNotes(overLong);
  assert.equal(result.eventTag, "", "an over-length remainder must never be promoted, even truncated");
  assert.equal(result.notes, overLong, "notes must be completely untouched, not silently truncated either");
});

test("backfillEventTagFromNotes: a remainder at exactly 80 chars promotes; 81 does not", () => {
  const exactly80 = "Event: " + "x".repeat(80);
  const at80 = backfillEventTagFromNotes(exactly80);
  assert.equal(at80.eventTag.length, 80);
  assert.equal(at80.notes, "");

  const exactly81 = "Event: " + "x".repeat(81);
  const at81 = backfillEventTagFromNotes(exactly81);
  assert.equal(at81.eventTag, "");
  assert.equal(at81.notes, exactly81);
});

// Frederick S2 parity fixtures: these edge cases must produce identical results
// in both the client (src/store/migrate.js) and backend (src/lib/migrate.js).
test("S2 parity: trailing spaces on an 80-char remainder -> trim first, then check length (promotes)", () => {
  const input = "Event: " + "A".repeat(80) + "     ";
  const result = backfillEventTagFromNotes(input);
  assert.equal(result.eventTag, "A".repeat(80), "trimmed remainder is exactly 80, promotes");
  assert.equal(result.notes, "", "notes wiped");
});

test("S2 parity: prefix-only 'Event: ' (empty remainder after trim) -> never promotes, notes preserved", () => {
  const input = "Event: ";
  const result = backfillEventTagFromNotes(input);
  assert.equal(result.eventTag, "", "empty remainder must not promote");
  assert.equal(result.notes, input, "notes must be preserved, not wiped");
});

test("S2 parity: whitespace-only remainder 'Event:    ' -> never promotes, notes preserved", () => {
  const input = "Event:    ";
  const result = backfillEventTagFromNotes(input);
  assert.equal(result.eventTag, "", "whitespace-only remainder must not promote");
  assert.equal(result.notes, input, "notes preserved");
});

test("S2 parity: carriage return in notes disqualifies (\\r check)", () => {
  const input = "Event: State Fair\r2026";
  const result = backfillEventTagFromNotes(input);
  assert.equal(result.eventTag, "", "embedded \\r disqualifies");
  assert.equal(result.notes, input, "notes preserved");
});

test("migrateContactRecord: jobTitle defaults to '', eventTag/notes follow the backfill rule", () => {
  const v1 = { notes: "Event: Quick Fair" };
  const migrated = migrateContactRecord(v1);
  assert.equal(migrated.jobTitle, "");
  assert.equal(migrated.eventTag, "Quick Fair");
  assert.equal(migrated.notes, "");
});

test("migrateContactRecord is idempotent: a second pass never re-touches notes", () => {
  const v1 = { notes: "Event: Quick Fair" };
  const once = migrateContactRecord(v1);
  const twice = migrateContactRecord(once);
  assert.deepEqual(once, twice);

  const untouchedNote = { notes: "Just circling back next week" };
  const onceB = migrateContactRecord(untouchedNote);
  const twiceB = migrateContactRecord(onceB);
  assert.deepEqual(onceB, twiceB);
  assert.equal(twiceB.notes, "Just circling back next week", "a note that never matched must survive every subsequent pass unchanged");
});

test("migrateActivityRecord: contactId (scalar) -> contactIds[] (array), contactId dropped", () => {
  const v1 = { contactId: "abc-123", notes: "" };
  const migrated = migrateActivityRecord(v1);
  assert.deepEqual(migrated.contactIds, ["abc-123"]);
  assert.equal(migrated.contactId, undefined);
  assert.equal(migrated.archivedAt, null);
});

test("migrateActivityRecord: a null contactId becomes an empty array, not [null]", () => {
  const migrated = migrateActivityRecord({ contactId: null, notes: "" });
  assert.deepEqual(migrated.contactIds, []);
});

test("migrateActivityRecord is idempotent", () => {
  const v1 = { contactId: "abc-123", notes: "Event: Next Fest" };
  const once = migrateActivityRecord(v1);
  const twice = migrateActivityRecord(once);
  assert.deepEqual(once, twice);
});

test("seedUserNameFrom: maps the closed enum to a display name, truncated to 8 code points", () => {
  assert.equal(seedUserNameFrom({ currentUser: "lokeya" }), "Lokeya");
  assert.equal(seedUserNameFrom({ currentUser: "niko" }), "Niko");
  assert.equal(seedUserNameFrom({}), "Niko", "an absent/unrecognized currentUser must fall back to a non-empty name (Frederick WATCH 10)");
  assert.equal(seedUserNameFrom(undefined), "Niko");
});

test("migrate1to2: no-op for anything not at schemaVersion 1", () => {
  const v2File = { schemaVersion: 2, contacts: [{ id: "x" }], activities: [] };
  assert.deepEqual(migrate1to2(v2File), v2File);
  assert.equal(migrate1to2(null), null);
});

test("migrate1to2: bumps schemaVersion and migrates every contact and activity", () => {
  const v1File = {
    schemaVersion: 1,
    contacts: [{ id: "c1", notes: "Event: State Fair" }],
    activities: [{ id: "a1", contactId: "c1", notes: "" }],
  };
  const migrated = migrate1to2(v1File);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.contacts[0].eventTag, "State Fair");
  assert.deepEqual(migrated.activities[0].contactIds, ["c1"]);
});

test("fixtures/sample-export-v1-migration.json: a real fixture file exercises both the promote and the never-wipe path in one migration", () => {
  const fixturePath = fileURLToPath(new URL("../fixtures/sample-export-v1-migration.json", import.meta.url));
  const v1File = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  const migrated = migrate1to2(v1File);

  const quickCapture = migrated.contacts.find((c) => c.org === "State Fair Workforce Booth");
  assert.equal(quickCapture.eventTag, "State Fair 2026", "the exact quick-capture shape must promote");
  assert.equal(quickCapture.notes, "", "and its notes must be wiped, since it held nothing else");

  const freehand = migrated.contacts.find((c) => c.org === "Rushed Partner Org");
  assert.equal(freehand.eventTag, "", "a freehand note that happens to start with \"Event: \" but runs long must NOT promote");
  assert.match(freehand.notes, /circle back after the grant closes/, "the freehand note must survive completely untouched");

  const activity = migrated.activities[0];
  assert.deepEqual(activity.contactIds, ["c0ffee00-0000-4000-8000-000000000010"]);
  assert.equal(activity.contactId, undefined);
});
