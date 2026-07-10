import test from "node:test";
import assert from "node:assert/strict";
import { validateContact, validateActivity, isValidUuid, isValidDateStr } from "../src/lib/validators.js";

const VALID_CONTACT = {
  id: "11111111-1111-4111-8111-111111111111",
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
};

test("validateContact accepts a well-formed active contact", () => {
  assert.deepEqual(validateContact(VALID_CONTACT), []);
});

test("INV-1: active contact without nextFollowUpDate is rejected", () => {
  const problems = validateContact({ ...VALID_CONTACT, nextFollowUpDate: "" });
  assert.ok(problems.some((p) => p.includes("next follow-up date")));
});

test("INV-1: active contact with null nextFollowUpDate is rejected", () => {
  const problems = validateContact({ ...VALID_CONTACT, nextFollowUpDate: null });
  assert.ok(problems.length > 0);
});

test("INV-2: archived contact without a reason is rejected", () => {
  const problems = validateContact({ ...VALID_CONTACT, status: "archived", archivedReason: "", nextFollowUpDate: null });
  assert.ok(problems.some((p) => p.includes("archive reason")));
});

test("INV-2: archived contact with a reason and no follow-up date is accepted", () => {
  const problems = validateContact({ ...VALID_CONTACT, status: "archived", archivedReason: "Org closed", nextFollowUpDate: null });
  assert.deepEqual(problems, []);
});

test("INV-7: unknown enum values are rejected on every enum field", () => {
  assert.ok(validateContact({ ...VALID_CONTACT, prong: "nonprofit" }).length > 0);
  assert.ok(validateContact({ ...VALID_CONTACT, stage: "hot" }).length > 0);
  assert.ok(validateContact({ ...VALID_CONTACT, assignee: "someone-else" }).length > 0);
  assert.ok(validateContact({ ...VALID_CONTACT, status: "deleted" }).length > 0);
});

test("INV-4: malformed id is rejected", () => {
  assert.ok(validateContact({ ...VALID_CONTACT, id: "not-a-uuid" }).length > 0);
  assert.equal(isValidUuid("11111111-1111-4111-8111-111111111111"), true);
  assert.equal(isValidUuid("not-a-uuid"), false);
});

test("org length bounds (1..120)", () => {
  assert.ok(validateContact({ ...VALID_CONTACT, org: "" }).length > 0);
  assert.ok(validateContact({ ...VALID_CONTACT, org: "x".repeat(121) }).length > 0);
  assert.deepEqual(validateContact({ ...VALID_CONTACT, org: "x".repeat(120) }), []);
});

test("date shape: YYYY-MM-DD only", () => {
  assert.equal(isValidDateStr("2026-07-09"), true);
  assert.equal(isValidDateStr("07/09/2026"), false);
  assert.equal(isValidDateStr(""), false);
  assert.equal(isValidDateStr(null), false);
});

const VALID_ACTIVITY = {
  id: "22222222-2222-4222-8222-222222222222",
  contactId: null,
  date: "2026-07-09",
  title: "Career fair booth",
  prong: "employer",
  deliverableCode: null,
  preEts: true,
  status: "completed",
  partnerTypes: [],
  reportParagraph: "",
  pasteTarget: "",
  quarterKey: "2026-Q4",
  assignee: "lokeya",
  source: "manual",
  notes: "",
};

test("validateActivity accepts a well-formed activity", () => {
  assert.deepEqual(validateActivity(VALID_ACTIVITY), []);
});

test("validateActivity rejects a bad deliverableCode", () => {
  assert.ok(validateActivity({ ...VALID_ACTIVITY, deliverableCode: "XX-9" }).length > 0);
});

test("validateActivity rejects an unknown partnerType", () => {
  assert.ok(validateActivity({ ...VALID_ACTIVITY, partnerTypes: ["not-a-real-type"] }).length > 0);
});

test("validateActivity requires preEts to be boolean", () => {
  assert.ok(validateActivity({ ...VALID_ACTIVITY, preEts: "yes" }).length > 0);
});
