# Deviations, v3 backend build (Hubert)

Per the wing's contract discipline (I10): THL-CONTRACT-v3 is frozen (sha256
f499297bf6c341ed23e4a54ea687a0354025031e9b0f7d2c14f77cbde49a0d19), transcribed
verbatim into backend/supabase/contracts/THL-CONTRACT-v3.ts and never edited.
Any change to the frozen contract block itself would be logged here and would
route through the Manager to Simbo. This file is the honest record of that.

## Contract deviations: ZERO

The frozen TypeScript contract block was never edited. Verified mechanically,
not just claimed: the exact byte range Frederick's own hashing convention
identifies in backend-spec-v3.md (the bytes strictly between the fenced
` ```ts ` line and the closing ` ``` ` line, 10374 bytes, sha256
f499297bf6c341ed23e4a54ea687a0354025031e9b0f7d2c14f77cbde49a0d19) is confirmed
present, byte-identical, as a literal substring of
backend/supabase/contracts/THL-CONTRACT-v3.ts (a Python script did the
substring check and re-hashed the extracted source block independently; both
matched the pinned hash before this file was written).

No client-visible type, method signature, or return shape in the frozen
contract was changed to make anything in this build work. Two internal
implementation choices are worth naming here even though neither is a
contract deviation (the frozen contract does not specify RPC parameter or
return shapes, only the TypeScript DataStore/AuthStore surface the adapter
must present):

- `save_contact` / `save_event` return `{ applied, current_last_modified }`
  via SQL OUT parameters (a RAW RPC return shape, not the contract's
  `Promise<Contact>` / `Promise<ThroughlineEvent>`, which the adapter
  constructs by re-fetching). This is the SHOULD-FIX 3 "LWW conflict signal"
  item the build brief named explicitly as in-lane; not a deviation, a
  refinement Frederick's re-verify itself called for.
- `merge_duplicate_contact` archives the discarded contact (SF11) rather
  than literally "delete[s] the discarded record" as one prose line in
  backend-spec-v3.md section 9 puts it. This is NOT a new call on my part:
  Frederick's v3 re-verify (frederick-v3-reverify.md section 1, "SF11...
  DEAD") already reviewed and endorsed the archive-not-hard-delete approach
  as the correct SF11 fix, with no veto. `merge_duplicate_contact` is an
  internal RPC, not part of the frozen TypeScript contract, so this was
  never a contract question in the first place; named here anyway so the
  record is complete on every place this build's behavior might read as
  differing from spec prose.

## Non-contract build-scope simplifications (named honestly, not deviations from spec, but worth a reader's attention)

These are documented in full, with reasoning, in
backend/supabase/README.md's "Honest deferred list" and inline in the SQL
files at their exact location. Listed here only as a pointer so a reviewer
scanning DEVIATIONS.md does not miss them:

- `import_store_file` implements F7's SAFETY property (pre-import snapshot,
  all-or-nothing, lossless ids, idempotent) but does not reproduce the full
  v2.1 `merge.js` added/updated/conflicts/needsFix classification, only
  aggregate counts. See `backend/supabase/migrations/0003_events_attachments_wholestore.sql`
  file header.
- No live Supabase project exists. Everything requiring one (Vault/pgcrypto/
  pgsodium reachability at their real install paths, Realtime authorization,
  Auth config such as HIBP/min-password-length/confirm-email-off, Storage's
  real upload behavior) is named plainly in the build report's deferred
  list, not silently assumed working.
