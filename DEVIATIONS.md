# Throughline v3 ACCOUNTS, combined DEVIATIONS (both wings)

Both wings wrote their own DEVIATIONS.md at their worktree root; this
integration branch combines them into one file, unedited content, so
neither record is lost on merge. Edelgard's own integration-level
deviations (composition-root swap decisions, adjudications) are appended
in section 3.

No em or en dashes anywhere in this file.

---

# 1. Backend deviations (Hubert)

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

---

# 2. Frontend deviations (Lysithea)

Branch: feat/v3-frontend. Everything below is flagged loudly per the wing's
"never quietly redesign a contract" rule. None of these touch
THL-CONTRACT-v3 (the frozen contract block is transcribed verbatim,
byte-identical, in src/store/contract.v3.js, hash-verified against the
pinned f499297b... value). Additive helpers on the mock adapters follow the
SAME "extend, never bend" posture the v1/v2 build reports already
established for LocalStorageDataStore.

## 2.1 Contract-mandated removal: the old HTTP-mode email/password login screen

THL-CONTRACT-v3 says plainly: "No email field exists anywhere." The v2.1
HTTP-mode boot path (`showLoginForm` / `continueBootAfterAuth` in the old
app.js) used an email/password form. That screen is RETIRED outright this
round, replaced universally (both local and http STORE_MODE) by the new
AuthStore-gated username flow. This is not optional: shipping both would
mean an app that sometimes asks for an email, which the frozen contract
forbids. Not a contract change, a contract-driven code removal.

**Consequence, flagged, not silently absorbed:** `HttpDataStore` (Hubert's
v2.1 adapter) has its own internal notion of an authenticated session (a
cookie set by the old `/login` endpoint) that the new AuthStore layer never
calls. `STORE_MODE=http` against that OLD adapter is therefore a known,
deliberately un-patched incompatibility this round: it is not the real v3
backend (SupabaseDataStore, Edelgard's build), and resurrecting the old
email login to keep it limping along would violate the frozen contract.
Local mode (the default, and everything I built and verified against) is
completely unaffected. `verification/verify_http_mode.js` (Edelgard's own
integration suite, requires a live Hubert backend on port 4790, which is
not running in my sealed context) is red for this exact reason and was
deliberately not "fixed": both the retired login screen it drives and the
backend server it depends on are outside my lane.

**Edelgard's integration-level resolution of this deviation: see section 3,
item ADJ-2 (verify_http_mode.js retired, not rewritten).**

## 2.2 Migration detection and merge execution are an honest, labeled MOCK

Per integration-overview-v3.md section 5 step 4, the real candidate
detection and the real merge-on-"Yes" execution belong to Hubert's
`merge_duplicate_contact` RPC, called from Edelgard's SupabaseDataStore.
My lane is the tinder-style REVIEW UI. So the UI has something real to
render and be verified against, I built two small, clearly-labeled stand-
ins:

- `src/store/migrationMock.js` (`detectMigrationCandidates`): diffs local
  contacts against a lightweight reference snapshot taken at the account's
  first seed, producing the same four buckets the spec names (added,
  newer, possibleDuplicates, needsDateFix). A same-org, different-id local
  record is offered as a duplicate candidate against the org's reference
  row (verified end to end, including a self-caught matching bug, see the
  build report).
- `src/store/localStorageDataStore.js#mergeDuplicateContact` (additive, not
  part of the frozen DataStore interface): most-recently-updated record
  wins on fields, the union of interactions is kept (activities re-pointed,
  deduped), the discarded record is ARCHIVED, never hard-deleted (mirrors
  Frederick's SF11 ruling on the real backend).

Both are commented at the point of definition as mock stand-ins, and
Edelgard's real merge RPC replaces them with zero UI changes (the review
screen only needs the same four-bucket shape and an onDecision-style
callback either way).

**Edelgard's integration-level resolution of this deviation: see section 3,
item ADJ-1 (merge_duplicate_contact shape reconciled, review UI now consumes
the real RPC return shape).**

## 2.3 Event attachments are mocked as base64 data URLs, not a real bucket

`addEventAttachment`/`getEventAttachmentUrl`/`deleteEventAttachment` store
flyer bytes in a SEPARATE localStorage key (`throughline:v1:eventAttachments`,
never inside the main store blob, matching the contract's own "a JSON-only
backup carries event metadata but not flyer bytes" framing) and return a
`data:` URL in place of a real short-lived signed URL. The mime allowlist,
10MB cap, and 10-per-event cap are enforced client-side as a UX mirror of
what the real backend enforces server-side (F12: "never trust the
client" is the real security posture, not this mock).

**Edelgard's note: kept as-is (LOCAL AS DEFAULT). The real Storage bucket
path (`event-attachment-upload` Edge Function + `createSignedUrl`) needs a
live Supabase project; named in section 3 of the integration report.**

## 2.4 MockAuthStore: real hashing, not real security

Passwords and recovery PINs are hashed with Web Crypto SHA-256 (so
devtools never shows a raw secret) before touching localStorage, but this
is explicitly NOT the real security posture. The real posture is entirely
server-side (Argon2id via pgsodium, already B3-verified by Frederick).
Rate limiting is a per-tab, in-memory attempt counter that resets on
reload, illustrative only (the real floor is H8/F10, server-side).
`signOut("all-devices")` cannot be meaningfully distinguished from
`signOut("this-device")` in a single-browser mock (there is no second
device to sign out); both just clear this browser's session. All three
limits are documented inline in `src/store/mockAuthStore.js`'s file header.

**Edelgard's note: kept as-is (LOCAL AS DEFAULT). SupabaseAuthStore needs a
live project; named in section 3 of the integration report.**

## 2.5 Username and password floors are placeholders, not final rules

ACCOUNTS-DESIGN.md's open question 3 ("username rules: case sensitivity,
allowed characters, changeable later") is still unanswered by Niko as of
this build. I implemented a minimal floor (length 3+, case-insensitive
lookup as a friendly default) so sign-up/sign-in are usable, but this is
explicitly a placeholder pending that answer, not a design decision on my
part. Same for the password floor (8+ characters, client-side only): the
spec says "the backend sets the floor," so this is a stand-in for the real
Supabase Auth HIBP + min-length config (SF7, an open first-provisioning
item on Frederick's own docket).

## 2.6 Archive (renamed Log) stays the internal route `#/log`

Section 6.4 frames this explicitly as "a presentation rename plus a
full-history view. No new data." I kept the internal route, file name
(`log.js`), and store key untouched, changing only the heading, nav label,
and intro copy to "Archive." This minimizes regression risk to every
existing bookmark, deep link, and test assertion that already hardcodes
`#/log`, while satisfying the spec's own framing of the change as
presentational.

## 2.7 The event card's contextual action button has no per-page override

Section 5.2's table names Today, Partners, a partner's card, Events, and
Archive explicitly; it does not name an event's own card. I defaulted an
event card's rail button to the same "Log an event" as the Events list
(rather than inventing an unspecified override). A defensible reading, not
a literal spec instruction; flagged as a judgment call.

## 2.8 Desktop list-only routes show a prompt, not an auto-selected first item

At desktop width, a bare `#/partners`, `#/events`, or `#/settings` (no
item/section chosen yet) renders a calm "select from the list" prompt in
the main content pane rather than auto-navigating to the first item's
detail view. Auto-select was considered (and would look closer to Simbo's
static mockups, which always show something selected) but was intentionally
NOT implemented: it would mean the router silently redirects the moment you
land on a bare list route, a surprising side effect for back/forward
navigation and deep links. This choice is separate from, and was needed
to fix, a real self-caught bug (double-rendering the phone list markup a
second time in the main pane); see the build report.

## 2.9 Desktop breakpoint moved to 960px, replacing the old 860px sidebar rule

frontend-spec-v3.md section 5 says "about 960px and up." The v2.1 rule (a
plain `min-width: 860px` media query that repositioned the SAME `.tabbar`
markup into a sidebar) is fully superseded by the new `.rail-nav`, a
genuinely separate element with different contents (no Add tab, a
contextual action button, an account chip, no phone-only items). This is
a deliberate, spec-literal breakpoint change, not an incremental tweak.

---

# 3. Integration-level deviations and adjudications (Edelgard)

None of the below touch THL-CONTRACT-v3. Full reasoning for each lives in
`edelgard-v3-integration.md` on the blackboard; this section is the pointer
record so DEVIATIONS.md stays the one place a reviewer checks first.

- ADJ-1, merge_duplicate_contact shape: reconciled, detail in the
  integration report section on adjudications.
- ADJ-2, verify_http_mode.js: retired, not rewritten, detail in the
  integration report (contract-shaped call, not improvised).
- ADJ-3, desktop resize transition: a live mid-session resize verification
  added at the integration seam, detail in the integration report.
- Event attachments and AuthStore/DataStore stay on the LOCAL mock
  (LocalStorageDataStore + MockAuthStore) as the shipped default; the
  Supabase adapter pair is built and proven against Hubert's pglite harness
  but is NOT wired as the composition-root default this round, since no
  live Supabase project exists to point it at. Named exactly like the v2.1
  HttpDataStore pattern (LOCAL AS DEFAULT, the seam is real and provable
  locally, the live-project swap is a config flip). Full reasoning in the
  integration report's seam-wiring section.

---

## 3.1 v3 must-fix round (Edelgard, 2026-08-05): forced copy changes, Frederick's replacement gate M1 through M7

Every entry below is a forced change: Frederick's replacement gate over HEAD
bf841a7 would not sign off on the replacement until each one landed, and
Niko's replacement GO stands only with these fixes in. Simbo re-stamp is
queued. None of these touch THL-CONTRACT-v3's frozen TypeScript block; all
are UI copy strings in src/ui/copy.js and two component files.

### M1 (BLOCKER): the false encryption claim

Old string: "Everything is encrypted where it is stored, and you can always
get back in: reset with your PIN, or ask Niko. Your data is never lost.
Throughline never holds student information."

New string: "Your data is stored on this device only, in your browser, and
it never leaves it. It is not encrypted, so lock your phone and keep a
backup. Throughline never holds student information."

File: src/ui/copy.js:222 (COPY.accountDataProtection), rendered at
src/ui/views/settings/account.js:64.

Reason: forced, truthful description of the shipping LOCAL mode, Frederick
replacement-gate M1, Niko's replacement GO, Simbo re-stamp queued.

### M2: the hardcoded developer-mock line on the live Account pane

Old string: "This mock cannot show other devices from a single browser; the
real adapter lists them here." (was hardcoded directly in account.js, not
part of the copy deck)

New string: "Throughline is on this device only right now."

File: src/ui/copy.js:212 (COPY.accountOtherDevicesNote), rendered at
src/ui/views/settings/account.js:56.

Reason: forced, truthful description of the shipping LOCAL mode, Frederick
replacement-gate M2, Niko's replacement GO, Simbo re-stamp queued.

### M3: the false "Niko can reset your account" promise, both places it shipped

Old string (copy.js): "If you ever forget your password, this PIN lets you
reset it yourself in seconds. Save it in your password manager, or copy it
somewhere safe. And do not worry: if you ever lose both your password and
this PIN, you will not be locked out. Niko can reset your account for you,
and your data is never lost."

New string (copy.js): "If you ever forget your password, this PIN lets you
reset it yourself in seconds. Save it in your password manager, or copy it
somewhere safe. If you ever lose both your password and this PIN, we can
get your data back from a backup, but the account itself cannot be
recovered."

File: src/ui/copy.js:175 (COPY.pinVaultBody), rendered by
src/ui/components/pinVault.js at the vault card.

Old string (pinVault.js downloaded file text): "Keep this somewhere safe (a
password manager is best). If you ever forget your password, this PIN lets
you reset it yourself. If you ever lose this too, Niko can reset your
account for you. Your data is never lost."

New string (pinVault.js downloaded file text): "Keep this somewhere safe (a
password manager is best). If you ever forget your password, this PIN lets
you reset it yourself. If you ever lose this too, the account itself cannot
be recovered, but a backup can get your data back. Export one from Settings
so that door stays open."

File: src/ui/components/pinVault.js:19 (downloadPinFile, the
throughline-recovery-pin.txt a user actually downloads and keeps).

Reason (both instances): forced, truthful description of the shipping LOCAL
mode, Frederick replacement-gate M3, Niko's replacement GO, Simbo re-stamp
queued.

### M7: the shared-device disclosure sentence

Old string: none, this is a new line, not a replacement.

New string: "The sign-in keeps things tidy on a shared device. It is not a
real lock: anyone who can open this browser can make a new account and see
this data. Keep your phone locked."

File: src/ui/copy.js:230 (COPY.accountSharedDeviceNote), rendered at
src/ui/views/settings/account.js:65, in the same copy pass as M1.

Reason: forced, truthful disclosure that the v3 account gate is not real
per-account isolation, Frederick replacement-gate M7 (Manager decision: v3
ships as the honest local notebook this round), Niko's replacement GO,
Simbo re-stamp queued.
