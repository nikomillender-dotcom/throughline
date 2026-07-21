# Throughline v3 frontend, DEVIATIONS (Lysithea)

Branch: feat/v3-frontend. Everything below is flagged loudly per the wing's
"never quietly redesign a contract" rule. None of these touch
THL-CONTRACT-v3 (the frozen contract block is transcribed verbatim,
byte-identical, in src/store/contract.v3.js, hash-verified against the
pinned f499297b... value). Additive helpers on the mock adapters follow the
SAME "extend, never bend" posture the v1/v2 build reports already
established for LocalStorageDataStore.

No em or en dashes anywhere in this file.

---

## 1. Contract-mandated removal: the old HTTP-mode email/password login screen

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

## 2. Migration detection and merge execution are an honest, labeled MOCK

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

## 3. Event attachments are mocked as base64 data URLs, not a real bucket

`addEventAttachment`/`getEventAttachmentUrl`/`deleteEventAttachment` store
flyer bytes in a SEPARATE localStorage key (`throughline:v1:eventAttachments`,
never inside the main store blob, matching the contract's own "a JSON-only
backup carries event metadata but not flyer bytes" framing) and return a
`data:` URL in place of a real short-lived signed URL. The mime allowlist,
10MB cap, and 10-per-event cap are enforced client-side as a UX mirror of
what the real backend enforces server-side (F12: "never trust the
client" is the real security posture, not this mock).

## 4. MockAuthStore: real hashing, not real security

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

## 5. Username and password floors are placeholders, not final rules

ACCOUNTS-DESIGN.md's open question 3 ("username rules: case sensitivity,
allowed characters, changeable later") is still unanswered by Niko as of
this build. I implemented a minimal floor (length 3+, case-insensitive
lookup as a friendly default) so sign-up/sign-in are usable, but this is
explicitly a placeholder pending that answer, not a design decision on my
part. Same for the password floor (8+ characters, client-side only): the
spec says "the backend sets the floor," so this is a stand-in for the real
Supabase Auth HIBP + min-length config (SF7, an open first-provisioning
item on Frederick's own docket).

## 6. Archive (renamed Log) stays the internal route `#/log`

Section 6.4 frames this explicitly as "a presentation rename plus a
full-history view. No new data." I kept the internal route, file name
(`log.js`), and store key untouched, changing only the heading, nav label,
and intro copy to "Archive." This minimizes regression risk to every
existing bookmark, deep link, and test assertion that already hardcodes
`#/log`, while satisfying the spec's own framing of the change as
presentational.

## 7. The event card's contextual action button has no per-page override

Section 5.2's table names Today, Partners, a partner's card, Events, and
Archive explicitly; it does not name an event's own card. I defaulted an
event card's rail button to the same "Log an event" as the Events list
(rather than inventing an unspecified override). A defensible reading, not
a literal spec instruction; flagged as a judgment call.

## 8. Desktop list-only routes show a prompt, not an auto-selected first item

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

## 9. Desktop breakpoint moved to 960px, replacing the old 860px sidebar rule

frontend-spec-v3.md section 5 says "about 960px and up." The v2.1 rule (a
plain `min-width: 860px` media query that repositioned the SAME `.tabbar`
markup into a sidebar) is fully superseded by the new `.rail-nav`, a
genuinely separate element with different contents (no Add tab, a
contextual action button, an account chip, no phone-only items). This is
a deliberate, spec-literal breakpoint change, not an incremental tweak.
