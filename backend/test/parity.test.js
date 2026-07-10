// Contract-fidelity guard: the backend's enum closed-sets (src/lib/
// validators.js) are a deliberate PARITY COPY of the front end's
// src/store/validators.js, not a shared import (the backend is a standalone
// service per the wing charter). This test diffs the two files' enum arrays
// at test time so drift is caught immediately instead of discovered by
// Frederick or, worse, in production.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PRONGS, STAGES, ASSIGNEES, CONTACT_STATUSES, ACTIVITY_STATUSES, ACTIVITY_SOURCES, WEEKDAYS } from "../src/lib/validators.js";

const frontendPath = fileURLToPath(new URL("../../src/store/validators.js", import.meta.url));

function extractArray(source, constName) {
  const re = new RegExp(`export const ${constName} = (\\[[^\\]]*\\]);`);
  const m = source.match(re);
  assert.ok(m, `could not find ${constName} in the frontend validators.js (has the export been renamed or removed?)`);
  // eslint-disable-next-line no-eval
  return JSON.parse(m[1].replace(/'/g, '"'));
}

test("enum parity: backend closed-sets match the frontend's byte for byte", { skip: !fs.existsSync(frontendPath) && "frontend source not found in this checkout" }, () => {
  const frontendSource = fs.readFileSync(frontendPath, "utf8");
  assert.deepEqual(PRONGS, extractArray(frontendSource, "PRONGS"));
  assert.deepEqual(STAGES, extractArray(frontendSource, "STAGES"));
  assert.deepEqual(ASSIGNEES, extractArray(frontendSource, "ASSIGNEES"));
  assert.deepEqual(CONTACT_STATUSES, extractArray(frontendSource, "CONTACT_STATUSES"));
  assert.deepEqual(ACTIVITY_STATUSES, extractArray(frontendSource, "ACTIVITY_STATUSES"));
  assert.deepEqual(ACTIVITY_SOURCES, extractArray(frontendSource, "ACTIVITY_SOURCES"));
  assert.deepEqual(WEEKDAYS, extractArray(frontendSource, "WEEKDAYS"));
});
