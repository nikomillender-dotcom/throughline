// Standalone fixture walkthrough: no live Supabase project, no HTTP server
// (this is a Postgres-RPC backend, not a REST server the old v1/v2/v2.1
// backend was; there is no local process to curl). This script is the
// closest honest equivalent: it applies the REAL migration files to a local
// pglite Postgres, signs up a real account (exercising handle_new_user),
// imports both fixtures through the real import_store_file RPC (proving
// migrate3to4_jsonb on the legacy fixture), and prints the decrypted
// export, so every step is inspectable exactly as `npm run seed && curl`
// was for the old backend. Run: node scripts/demo-fixture-walkthrough.mjs
// (from backend/supabase/).
//
// The equivalent LIVE-PROJECT curl call, once one exists (documented here
// so this script's RPC calls have a named real-world counterpart,
// reasoned not executed):
//
//   curl -X POST 'https://<project>.supabase.co/rest/v1/rpc/import_store_file' \
//     -H "apikey: <anon-key>" -H "Authorization: Bearer <user-jwt>" \
//     -H "Content-Type: application/json" \
//     -d '{"target_workspace_id":"<uuid>","raw_payload":<StoreFile JSON>,"caller_idempotency_key":"<uuid>"}'

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createTestDb, asUser, createSignedUpUser } from "../test/harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadFixture(name) {
  return readFileSync(path.join(__dirname, "..", "fixtures", name), "utf8");
}

async function main() {
  console.log("== Throughline v3 backend, standalone fixture walkthrough ==\n");

  console.log("[1/5] Applying migrations 0001..0005 to a local pglite Postgres...");
  const db = await createTestDb();
  console.log("      OK, schema + all RPCs live.\n");

  console.log("[2/5] Signing up 'demo-navigator' (fires handle_new_user: workspace + settings seeded)...");
  const { userId, workspaceId } = await createSignedUpUser(db, "demo-navigator");
  await asUser(db, userId);
  console.log(`      userId=${userId} workspaceId=${workspaceId}\n`);

  console.log("[3/5] Importing sample-store-v4.json (fresh v3 shape, 2 contacts, 1 activity, 1 event)...");
  const v4Payload = loadFixture("sample-store-v4.json");
  const r1 = await db.query(
    `select import_store_file($1, $2::jsonb, gen_random_uuid()) as result;`,
    [workspaceId, v4Payload]
  );
  console.log("      result:", r1.rows[0].result, "\n");

  console.log("[4/5] Importing sample-store-v3-legacy.json (schemaVersion 3, no events key,");
  console.log("      exercises migrate3to4_jsonb's 'seed empty events array + bump version')...");
  const legacyPayload = loadFixture("sample-store-v3-legacy.json");
  const r2 = await db.query(
    `select import_store_file($1, $2::jsonb, gen_random_uuid()) as result;`,
    [workspaceId, legacyPayload]
  );
  console.log("      result:", r2.rows[0].result, "\n");

  console.log("[5/5] export_workspace: decrypted PII round-trip proof...");
  const exported = await db.query(`select export_workspace($1) as data;`, [workspaceId]);
  const data = exported.rows[0].data;
  console.log(`      contacts: ${data.contacts.length}, activities: ${data.activities.length}, events: ${data.events.length}`);
  console.log(`      first contact name (decrypted): "${data.contacts[0].contact_name}"`);
  console.log(`      first event attendeeNames (decrypted): "${data.events[0]?.attendee_names}"`);
  console.log(`      first event reminderLeadsMinutes: ${JSON.stringify(data.events[0]?.reminder_leads_minutes)}`);

  console.log("\n== Walkthrough complete, all RPCs ran against real Postgres, no errors. ==");
}

main().catch((e) => {
  console.error("WALKTHROUGH FAILED:", e.message);
  process.exit(1);
});
