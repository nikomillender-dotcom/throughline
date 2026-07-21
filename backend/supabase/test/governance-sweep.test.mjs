// Exercises 0006_governance_sweep_fix.sql and stands in as the executable
// half of the H12 SECURITY DEFINER governance sweep documented in
// backend/supabase/README.md: every definer function that takes a
// target_workspace_id is adversarially called with a non-member workspace
// id and must be rejected.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, asUser, createSignedUpUser } from "./harness.mjs";

test("audit_pii_softflag can no longer be called directly by an authenticated client (the fixed gap)", async () => {
  const db = await createTestDb();
  const { userId } = await createSignedUpUser(db, "auditflaguser");
  await asUser(db, userId);
  await assert.rejects(
    db.query(`select audit_pii_softflag(gen_random_uuid(), 'contact', gen_random_uuid(), array['notes']);`),
    /permission denied/
  );
});

test("audit_pii_softflag STILL works when called internally (via save_activity's PII soft-scan)", async () => {
  const db = await createTestDb();
  const { userId, workspaceId } = await createSignedUpUser(db, "auditflaginternal");
  await asUser(db, userId);
  await db.query(
    `select * from save_activity($1,gen_random_uuid(),current_date,'T','community','',null,false,'completed','{}','','', 'niko','manual','my client Jordan Smith needs help', '{}', '', null, null, null);`,
    [workspaceId]
  );
  const flagged = await db.query(
    `select * from audit_log where workspace_id=$1 and action='pii.softflag';`,
    [workspaceId]
  );
  assert.equal(flagged.rows.length, 1, "the internal call from save_activity must still succeed and log the flag");
  assert.deepEqual(flagged.rows[0].meta_json.fields, ["notes"]);
});

// Adversarial sweep: every SECURITY DEFINER function that takes a
// target_workspace_id argument must reject a workspace the caller is not a
// member of. One assertion per function on the current governance table.
test("H12 adversarial sweep: non-member target_workspace_id is rejected by every listed definer RPC", async () => {
  const db = await createTestDb();
  const { userId: aUser, workspaceId: wsA } = await createSignedUpUser(db, "sweepuserA");
  const { workspaceId: wsB } = await createSignedUpUser(db, "sweepuserB");
  await asUser(db, aUser); // authenticated as A, probing B's workspace

  const randomId = () => "select gen_random_uuid()";
  const calls = [
    `save_contact('${wsB}', gen_random_uuid(), 'x','y','','','', 'community','new','', null, current_date, '', '', 'active', '', null, null)`,
    `list_contacts('${wsB}')`,
    `get_contact('${wsB}', gen_random_uuid())`,
    `archive_contact('${wsB}', gen_random_uuid(), 'reason')`,
    `restore_contact('${wsB}', gen_random_uuid(), current_date)`,
    `delete_contact_cascade('${wsB}', gen_random_uuid())`,
    `save_activity('${wsB}', gen_random_uuid(), current_date, 't', 'community', '', null, false, 'completed', '{}', '', '', 'niko', 'manual', '', '{}', '', null, null, null)`,
    `list_activities('${wsB}')`,
    `get_activity('${wsB}', gen_random_uuid())`,
    `archive_activity('${wsB}', gen_random_uuid())`,
    `restore_activity('${wsB}', gen_random_uuid())`,
    `delete_activity('${wsB}', gen_random_uuid())`,
    `update_activity_note('${wsB}', gen_random_uuid(), 'x')`,
    `update_activity_promise('${wsB}', gen_random_uuid(), 'x', null, 'open')`,
    `save_event('${wsB}', gen_random_uuid(), 'n', current_date, null, array['community']::prong[], '{}'::uuid[], '{}'::uuid[], '', '{}'::int[], null, null, '', null)`,
    `list_events('${wsB}')`,
    `get_event('${wsB}', gen_random_uuid())`,
    `delete_event('${wsB}', gen_random_uuid())`,
    `make_attendee_a_partner('${wsB}', gen_random_uuid(), 'n', 'o', 'community', 'new', current_date, gen_random_uuid())`,
    `merge_duplicate_contact('${wsB}', gen_random_uuid(), gen_random_uuid(), gen_random_uuid())`,
    `get_or_create_feed_token('${wsB}')`,
    `rotate_feed_token('${wsB}')`,
    `record_event_attachment('${wsB}', gen_random_uuid(), 'p', 'f.pdf', 'application/pdf', 1000, gen_random_uuid())`,
    `delete_event_attachment('${wsB}', gen_random_uuid())`,
    `export_workspace('${wsB}')`,
    `wipe_workspace('${wsB}')`,
    `import_store_file('${wsB}', '{}'::jsonb, gen_random_uuid())`,
    `write_snapshot('${wsB}', 'pre-import', 'f', '{}'::jsonb)`,
    `read_snapshot('${wsB}', gen_random_uuid())`,
    `recompute_promise_projection('${wsB}', gen_random_uuid())`,
  ];

  for (const call of calls) {
    await assert.rejects(
      db.query(`select ${call};`),
      /not a member of this workspace/,
      `expected rejection for: ${call}`
    );
  }
});
