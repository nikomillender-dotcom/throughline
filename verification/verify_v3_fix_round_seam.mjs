// v3 CONSOLIDATED FIX ROUND regression suite (Edelgard, 2026-07-21), a
// SEPARATE file from verify_v3_supabase_seam.mjs on purpose: that file's
// 13 tests are Frederick's own pinned reference count from the build
// checkpoint (edelgard-v3-fixes.md reports "seam 13/13 + new tests"), so
// this fix round's additions live here instead of edited into it, keeping
// that file's own count and content untouched and independently re-diffable.
//
// Covers, against Hubert's REAL pglite-backed SQL (via the same shim
// verify_v3_supabase_seam.mjs uses, extended this round with a Storage
// emulation and a refresh_token grant handler, see _v3SupabaseSeamShim.mjs):
//   - SF-B: SupabaseDataStore.deleteEvent's Storage orphan-cleanup fix
//     (both failure modes: the ordering bug and the wrong-key bug).
//   - SF-C: SupabaseRestClient session persistence (refresh-token restore
//     across a simulated reload) + the honest-failure path for a dead
//     refresh token.
//   - SF-D: mapAuthError's hardened, status/body-code-first mapping.
//
// Run: node --test verification/verify_v3_fix_round_seam.mjs
// (requires backend/supabase/node_modules, same as verify_v3_supabase_seam.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../backend/supabase/test/harness.mjs";
import { makeSeamFetch } from "./_v3SupabaseSeamShim.mjs";
import { SupabaseRestClient } from "../src/store/supabaseRestClient.js";
import { SupabaseDataStore } from "../src/store/supabaseDataStore.js";
import { SupabaseAuthStore, mapAuthError } from "../src/store/supabaseAuthStore.js";

const ANON_KEY = "test-anon-key";

/** Same shape as verify_v3_supabase_seam.mjs's own createBackend, PLUS a
 *  shared storageObjects Map (SF-B) exposed for direct assertions, and
 *  makeRig() takes an options bag so SF-C tests can inject a fake
 *  Storage-shaped object (or share ONE across two rigs, simulating a
 *  reload: same physical storage, a brand-new in-memory client). */
function createBackend(db) {
  const identities = new Map();
  const passwords = new Map();
  const storageObjects = new Map(); // "bucket/path" -> true, shim-only fake bucket
  return {
    storageObjects,
    makeRig(opts = {}) {
      const fetchImpl = makeSeamFetch(db, { identities, passwords, anonKey: ANON_KEY, storageObjects });
      const client = new SupabaseRestClient({
        url: "https://seam.test",
        anonKey: ANON_KEY,
        fetchImpl,
        storage: opts.storage !== undefined ? opts.storage : null, // null: no persistence, matches every OTHER seam test's existing behavior
      });
      const authStore = new SupabaseAuthStore(client);
      const store = new SupabaseDataStore(client);
      return { client, authStore, store };
    },
  };
}

/** A Map-backed fake `Storage` (localStorage shape): getItem/setItem/
 *  removeItem. Sharing ONE instance across two `makeRig({ storage })` calls
 *  is exactly what simulates a reload: real localStorage physically
 *  survives a reload (only the JS heap is destroyed), so a NEW client
 *  instance reading the SAME backing Map is a faithful model of "a second
 *  page load, same browser profile." */
function makeFakeStorage() {
  const map = new Map();
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

async function signUpAndInit(backend, username, password, rigOpts) {
  const rig = backend.makeRig(rigOpts);
  const result = await rig.authStore.signUp(username, password);
  assert.equal(result.ok, true, `signUp should succeed: ${JSON.stringify(result)}`);
  await rig.store.init();
  return { ...rig, signUpResult: result };
}

// ============================================================
// SF-B: deleteEvent's Storage orphan-cleanup fix
// ============================================================

test("SF-B regression: deleteEvent removes the REAL server-minted Storage object (fails on the pre-fix ordering+key bugs)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store, client } = await signUpAndInit(backend, "sfbattach", "a very good password fixround1");

  const event = await store.saveEvent({
    name: "Attachment Delete Fair", eventDate: "2031-05-01", eventTime: null,
    prongs: ["community"],
  });

  // Simulates what the REAL event-attachment-upload Edge Function does: a
  // server-minted RANDOM filename (event-attachment-upload/index.ts:117-118),
  // never the attachment row's own id, uploaded to Storage, then recorded
  // via record_event_attachment with that EXACT storage_path.
  const mintedPath = `${store.workspaceId}/${event.id}/${crypto.randomUUID()}.pdf`;
  await client.storage.upload("event-attachments", mintedPath, new Blob(["fake pdf bytes"], { type: "application/pdf" }));
  const attachmentId = await client.rpc("record_event_attachment", {
    target_workspace_id: store.workspaceId,
    target_event_id: event.id,
    storage_path: mintedPath,
    file_name: "flyer.pdf",
    mime_type: "application/pdf",
    size_bytes: 14,
    caller_idempotency_key: crypto.randomUUID(),
  });
  assert.ok(attachmentId, "the attachment metadata row must exist before delete");
  assert.ok(
    backend.storageObjects.has(`event-attachments/${mintedPath}`),
    "sanity: the object is really in the fake bucket before delete"
  );
  // Sanity that the WRONG (pre-fix) key would never have matched anything,
  // proving failure 2 (wrong key) independent of failure 1 (ordering):
  // the pre-fix code built `${workspaceId}/${eventId}/${attachmentRowId}`.
  const wrongKey = `event-attachments/${store.workspaceId}/${event.id}/${attachmentId}`;
  assert.notEqual(wrongKey, `event-attachments/${mintedPath}`, "sanity: the reconstructed wrong key really does differ from the real one");

  await store.deleteEvent(event.id);

  assert.equal(
    backend.storageObjects.has(`event-attachments/${mintedPath}`),
    false,
    "SF-B: deleteEvent must remove the Storage object at its REAL server-minted path, not leave it orphaned"
  );
  const afterDelete = await store.getEvent(event.id);
  assert.equal(afterDelete, null, "the event metadata itself is still gone, same as before the fix");
});

test("SF-B: deleteEvent with NO attachments never calls Storage at all (no needless remove call, no error)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store } = await signUpAndInit(backend, "sfbnoattach", "a very good password fixround2");
  const event = await store.saveEvent({ name: "No Attachments Fair", eventDate: "2031-05-02", eventTime: null, prongs: ["school"] });
  await assert.doesNotReject(() => store.deleteEvent(event.id));
  assert.equal(await store.getEvent(event.id), null);
});

test("N-a regression: a Storage cleanup failure on deleteEvent is SURFACED (broadcast on the store's own pub-sub), not a silent empty catch", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const { store, client } = await signUpAndInit(backend, "sfbsurface", "a very good password fixround3");
  const event = await store.saveEvent({ name: "Surfacing Fair", eventDate: "2031-05-03", eventTime: null, prongs: ["employer"] });
  const mintedPath = `${store.workspaceId}/${event.id}/${crypto.randomUUID()}.pdf`;
  await client.storage.upload("event-attachments", mintedPath, new Blob(["fake pdf bytes"], { type: "application/pdf" }));
  await client.rpc("record_event_attachment", {
    target_workspace_id: store.workspaceId, target_event_id: event.id, storage_path: mintedPath,
    file_name: "flyer.pdf", mime_type: "application/pdf", size_bytes: 14, caller_idempotency_key: crypto.randomUUID(),
  });

  // Force the Storage remove call to fail (simulating a real transient
  // Storage outage) by breaking the client's remove method for this one rig.
  const originalRemove = client.storage.remove;
  client.storage.remove = async () => { throw new Error("simulated Storage outage"); };

  const events = [];
  store.subscribe((e) => events.push(e));

  await assert.doesNotReject(
    () => store.deleteEvent(event.id),
    "a Storage cleanup failure must never fail the whole deleteEvent call (the metadata delete already succeeded)"
  );

  const cleanupEvent = events.find((e) => e.type === "storageCleanupFailed");
  assert.ok(cleanupEvent, "a storageCleanupFailed event must be broadcast, not silently swallowed");
  assert.equal(cleanupEvent.op, "deleteEvent");
  assert.deepEqual(cleanupEvent.paths, [mintedPath]);
  assert.match(cleanupEvent.error, /simulated Storage outage/);

  client.storage.remove = originalRemove;
});

// ============================================================
// SF-C: session persistence (refresh-token restore across a reload)
// ============================================================

test("SF-C regression: a NEW client instance restores the session from a persisted refresh token, same as surviving a reload", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const sharedStorage = makeFakeStorage();

  // rigA is "the tab before reload": signs up, storage now holds a refresh token.
  const rigA = await signUpAndInit(backend, "sfcreload", "a very good password fixround4", { storage: sharedStorage });
  assert.ok(sharedStorage.getItem("throughline:v3:supabase-session"), "signUp must persist a refresh token to storage");

  // rigB is "the SAME tab after a reload": a brand-new client/store/authStore
  // (nothing carried over in memory), but the SAME physical storage.
  const rigB = backend.makeRig({ storage: sharedStorage });
  assert.equal(rigB.client.session, null, "sanity: the new client instance starts with NO in-memory session, exactly like a real reload");

  const restoredAccount = await rigB.authStore.getSession();
  assert.ok(restoredAccount, "SF-C: getSession() must restore a real session from the persisted refresh token");
  assert.equal(restoredAccount.username, "sfcreload");

  // And the restored session is actually USABLE, not just a truthy object:
  // init() + a real RPC round trip through the newly-restored client.
  await rigB.store.init();
  const saved = await rigB.store.saveContact({
    org: "Post-Reload Org", contactName: "Reload Proof", prong: "community", status: "active", nextFollowUpDate: "2031-01-01",
  });
  assert.equal(saved.contactName, "Reload Proof", "the restored session's access token must actually authenticate real RPC calls");
});

test("SF-C regression: a DEAD/invalid persisted refresh token fails HONESTLY (null, not a crash, not a retry loop) and clears itself", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const storage = makeFakeStorage();
  storage.setItem("throughline:v3:supabase-session", JSON.stringify({ refresh_token: "refresh-00000000-0000-0000-0000-000000000000" }));

  const rig = backend.makeRig({ storage });
  const account = await rig.authStore.getSession();
  assert.equal(account, null, "a dead refresh token must resolve to null (honest re-auth UX), never throw");
  assert.equal(storage.getItem("throughline:v3:supabase-session"), null, "the dead value must be cleared so the NEXT call fails fast instead of retrying a token that will never work");
});

test("SF-C: signOut clears the persisted refresh token (no restore possible after an explicit sign-out)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  const storage = makeFakeStorage();
  const rig = await signUpAndInit(backend, "sfcsignout", "a very good password fixround5", { storage });
  assert.ok(storage.getItem("throughline:v3:supabase-session"));

  await rig.authStore.signOut();
  assert.equal(storage.getItem("throughline:v3:supabase-session"), null, "signOut must clear the persisted refresh token");

  const rigAfter = backend.makeRig({ storage });
  const account = await rigAfter.authStore.getSession();
  assert.equal(account, null, "no session should be restorable after a real sign-out");
});

test("SF-C: with NO storage configured (today's pre-persistence shape), a new client genuinely has no session to restore (parity check, not a regression)", async () => {
  const db = await createTestDb();
  const backend = createBackend(db);
  await signUpAndInit(backend, "sfcnostorage", "a very good password fixround6", { storage: null });
  const rigB = backend.makeRig({ storage: null });
  const account = await rigB.authStore.getSession();
  assert.equal(account, null, "with no storage, there is genuinely nothing to restore from, an explicit, honest null, not an error");
});

// ============================================================
// SF-D: mapAuthError hardening (status/body-code-first, message text
// demoted to a labeled fallback). Tested directly as a pure function: this
// IS the actual fixed code (not a re-implementation), just exercised
// against constructed err shapes that mirror exactly what
// SupabaseRestClient._request throws for a given status+body, which is
// more precise than driving it through a full HTTP round trip for a pure
// mapping function.
// ============================================================

function makeErr(status, body) {
  const err = new Error(body?.message || body?.msg || `HTTP ${status}`);
  err.status = status;
  err.body = body;
  return err;
}

test("SF-D regression: signUp maps by STATUS first (422 -> username-taken) even when the message text says nothing about it", async () => {
  const err = makeErr(422, { message: "some unrelated future GoTrue wording" });
  assert.equal(mapAuthError(err, "signUp"), "username-taken", "422 alone must resolve username-taken, per-status, not per-wording");
});

test("SF-D regression: signUp 429 maps to rate-limited by status alone, no message needed", async () => {
  const err = makeErr(429, { message: "anything" });
  assert.equal(mapAuthError(err, "signUp"), "rate-limited");
});

test("SF-D regression: signUp weak-password still resolves via the labeled message fallback WITHIN the 400 bucket", async () => {
  const err = makeErr(400, { msg: "Password should be at least 10 characters" });
  assert.equal(mapAuthError(err, "signUp"), "weak-password");
});

test("SF-D regression: signUp with a status we don't recognize and NO matching wording degrades to unknown, never a wrong specific code", async () => {
  const err = makeErr(500, { message: "Internal Server Error" });
  assert.equal(mapAuthError(err, "signUp"), "unknown");
});

test("F9 posture must not regress: signIn maps EVERY non-429 failure to invalid-credentials, whatever the status/message says", async () => {
  const casesThatMustAllReadTheSame = [
    makeErr(400, { message: "Invalid login credentials" }),
    makeErr(404, { message: "User not found" }), // a hypothetical future wording change
    makeErr(422, { message: "unexpected" }),
    makeErr(undefined, { message: "network-shaped error, no status at all" }),
  ];
  for (const err of casesThatMustAllReadTheSame) {
    assert.equal(mapAuthError(err, "signIn"), "invalid-credentials", `every non-429 signIn failure must read invalid-credentials (case: ${JSON.stringify(err.body)})`);
  }
  assert.equal(mapAuthError(makeErr(429, { message: "anything" }), "signIn"), "rate-limited", "429 is still the one carve-out, by status");
});

test("SF-D regression: resetPasswordWithPin prefers OUR edge function's own body.code over status or message text", async () => {
  // Our reset-password function's real non-2xx bodies (index.ts:80/85/96):
  // {ok:false, code:"rate-limited"} @429, {ok:false, code:"weak-password"} @422,
  // {ok:false, code:"invalid-pin"} @401. Message text ("HTTP 422" etc, since
  // _request's Error message falls back to that when no .message/.msg field
  // exists on the body) would never match any of these strings, which is
  // EXACTLY the previously-broken path this fix closes: the old
  // message-sniffing-only version mis-mapped weak-password to invalid-pin
  // here, since "HTTP 422" contains neither "password" nor "pin".
  assert.equal(mapAuthError(makeErr(422, { ok: false, code: "weak-password" }), "resetPasswordWithPin"), "weak-password");
  assert.equal(mapAuthError(makeErr(429, { ok: false, code: "rate-limited" }), "resetPasswordWithPin"), "rate-limited");
  assert.equal(mapAuthError(makeErr(401, { ok: false, code: "invalid-pin" }), "resetPasswordWithPin"), "invalid-pin");
});

test("SF-D regression: resetPasswordWithPin falls back to STATUS when body.code is missing, still never mis-maps weak-password to invalid-pin", async () => {
  assert.equal(mapAuthError(makeErr(422, { message: "some other shape entirely" }), "resetPasswordWithPin"), "weak-password");
  assert.equal(mapAuthError(makeErr(429, {}), "resetPasswordWithPin"), "rate-limited");
  assert.equal(mapAuthError(makeErr(401, null), "resetPasswordWithPin"), "invalid-pin");
});
