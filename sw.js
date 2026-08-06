// Offline app shell service worker (frontend-spec.md section 2.3). Cache-first
// for the shell. There is no remote data in this demo (data lives in the
// DataStore mock), so this file never fetches a remote origin. Bump
// CACHE_NAME on every shipped change so activate() clears the old shell.
//
// v2 (frontend-spec-v2.md section 13.6, Frederick pre-flag BLOCKER 2): the
// delta adds ~18 files and deletes 2 (quickCapture.js, more.js). cache.addAll
// is atomic, so leaving a deleted file in this list would fail the WHOLE
// install and kill offline entirely; leaving CACHE_NAME unbumped would serve
// a half-upgraded app (new screens on the old router/adapter). Both are
// handled below.
//
// v2.1 (frontend-spec-v2.1.md section 14): five new files this round
// (orgAutocomplete.js, rankBadge.js, promisePrompt.js, partnerLabel.js, the
// support-ranks settings page), NO deletions. CACHE_NAME bumped to v4 so
// real installed users (Niko, Lokeya) upgrade cleanly instead of running
// the new router/screens against a stale cached shell.
//
// v3 (frontend-spec-v3.md section 11): auth screens, the migration UI,
// Events views, the attachment UI, the sync chip, and the settings account
// pane are all new this round. NO deletions (log.js/#/log stays; Archive is
// a presentation rename only, see log.js and the build report). CACHE_NAME
// bumps to v5 so a signed-out visitor gets the auth-gated shell, not a
// stale pre-accounts cache.
//
// v3 integration (Edelgard, edelgard-v3-integration.md): three new files,
// the real Supabase seam (supabaseRestClient.js, supabaseDataStore.js,
// supabaseAuthStore.js). These are STATIC imports in app.js (not lazy),
// so every boot fetches them regardless of STORE_MODE; missing them from
// the precache would break OFFLINE boot entirely, the exact v2 finding-2
// trap this file's own header already warns about. CACHE_NAME bumps to v6.
//
// v3 trial-fix round (Edelgard, 2026-07-21): no new files, but real content
// changes inside SEVEN already-precached ones (copy.js, dom.js, the three
// auth views, components.css, pinVault.js: the mobile create-account fix,
// the sign-out+confirm UX ruling, and the deleted email-promise copy).
// Same rule as always: an unbumped CACHE_NAME would serve the OLD, still-
// broken shell to anyone with a previously-installed service worker.
// CACHE_NAME bumps to v7.
//
// v3 desktop-stretch round (Edelgard, 2026-07-24): no new files, but real
// content changes inside SIX already-precached ones (tokens.css, base.css,
// components.css, screens.css, app.js, nav.js: Niko's wide/left-anchored
// desktop shell ruling). Same rule as always: an unbumped CACHE_NAME would
// leave anyone with a previously-installed service worker stuck on the OLD
// centered-720px shell forever, never seeing the new layout at all.
// CACHE_NAME bumps to v8.
//
// v3 phone-auth-fix round (Edelgard, 2026-07-28): the EMERGENCY round, dead
// Create Account / Sign In buttons on real phones (root cause: the auth
// screens centered themselves against the full un-shrunk screen height
// while a real on-screen keyboard covered the bottom third of it, with no
// scroll room to reach the button; see viewportKeyboard.js and
// components.css's .auth-screen comment for the full story). ONE new file
// this round (src/ui/viewportKeyboard.js), plus real content changes inside
// FIVE already-precached ones (index.html: the interactive-widget viewport
// meta hint; app.js: wires the fix in and stops the auth heading from
// stealing focus back from a view's own deliberate focus choice;
// components.css: the actual keyboard-aware CSS fix plus the
// input[type="password"] styling regression fix; constants.js and the two
// auth views: the username-prefill friction smoothing). Same rule as every
// prior round: an unbumped CACHE_NAME would leave anyone with a previously-
// installed service worker stuck on the OLD, still-broken auth shell,
// exactly the class of bug this whole round exists to kill. CACHE_NAME
// bumps to v9. skipWaiting/clients.claim below are UNCHANGED (still
// install() -> skipWaiting(), still activate() -> clients.claim() after
// deleting every cache key that is not this one).
//
// CORRECTION (M6a, Frederick's v3 replacement gate, must-fix round): the
// paragraph above used to end by claiming "the upgrade still takes effect
// on the very next load, no lingering old tab needed." That was wrong, and
// it is the kind of wrong a note is not allowed to be: Frederick reproduced
// it live, twice, on the real production lineage. Cache-first means the
// FIRST load after a deploy is answered from whichever cache is already
// open when that navigation's fetch event fires, which is still the
// OUTGOING shell (the new worker is only mid-install/activate at that exact
// moment). The new shell does not actually appear until the LOAD AFTER
// that one. skipWaiting plus clients.claim buys "no need to close every
// tab"; it does not buy "the very next load." See app.js's
// registerServiceWorker() for the real fix this round (M6b): a one-shot
// automatic reload the moment a newer worker claims an already-open page,
// so a navigator on a home-screen PWA (who has no manual "reload" gesture
// to reach for) never has to sit on a stale shell waiting for a load that
// was never going to happen on its own.
//
// v3 archive-cap round (Edelgard, 2026-08-05): one Niko-approved taste-flag
// fix (N1), real content changes inside TWO already-precached files
// (tokens.css: the new --log-row-max-width token; screens.css: the desktop-
// only .log-row cap that uses it). Same rule as always: an unbumped
// CACHE_NAME would leave anyone with a previously-installed service worker
// stuck on the OLD Archive layout, where a populated row's action button
// still strands itself out at the shell's far right edge. CACHE_NAME bumps
// to v10.
//
// v3 must-fix round (Edelgard, 2026-08-05, Frederick's replacement gate M1
// through M7): no new files, but real content changes inside SIX already-
// precached ones (copy.js: the honest local-mode account copy, the
// recovery-PIN truth, the sign-in reassurance line, the shared-device
// disclosure; account.js: the same honest copy wired in, plus hiding the
// dead "Sign out of all devices" button in mock mode; pinVault.js: the same
// recovery-PIN truth in the downloaded file text; signIn.js: the local-data
// reassurance line; app.js: the completeSignup() userName guard and the
// one-shot upgrade reload this file's own corrected note above now points
// to). An unbumped CACHE_NAME would leave anyone with a previously-installed
// service worker reading the FALSE "everything is encrypted" claim and the
// FALSE "Niko can reset your account" promise indefinitely, which is
// precisely the harm this whole round exists to stop. CACHE_NAME bumps to
// v11.
const CACHE_NAME = "throughline-shell-v11";

const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./sw.js",
  "./src/app.js",
  "./src/styles/tokens.css",
  "./src/styles/base.css",
  "./src/styles/components.css",
  "./src/styles/screens.css",
  "./src/ui/constants.js",
  "./src/ui/viewportKeyboard.js",
  "./src/ui/copy.js",
  "./src/ui/dom.js",
  "./src/ui/partnerLabel.js",
  "./src/ui/components/announcer.js",
  "./src/ui/components/icons.js",
  "./src/ui/components/nav.js",
  "./src/ui/components/addMenu.js",
  "./src/ui/components/pressMenu.js",
  "./src/ui/components/confirmDialog.js",
  "./src/ui/components/rankBadge.js",
  "./src/ui/components/orgAutocomplete.js",
  "./src/ui/components/promisePrompt.js",
  "./src/ui/components/syncChip.js",
  "./src/ui/components/filterSortPopup.js",
  "./src/ui/components/pinVault.js",
  "./src/ui/views/today.js",
  "./src/ui/views/partners.js",
  "./src/ui/views/partnerForm.js",
  "./src/ui/views/partnerCard.js",
  "./src/ui/views/interactionForm.js",
  "./src/ui/views/activityForm.js",
  "./src/ui/views/activityNote.js",
  "./src/ui/views/log.js",
  "./src/ui/views/onboarding.js",
  "./src/ui/views/events.js",
  "./src/ui/views/eventForm.js",
  "./src/ui/views/eventCard.js",
  "./src/ui/views/migrationReview.js",
  "./src/ui/views/auth/signIn.js",
  "./src/ui/views/auth/signUp.js",
  "./src/ui/views/auth/reset.js",
  "./src/ui/views/settings/landing.js",
  "./src/ui/views/settings/backup.js",
  "./src/ui/views/settings/calendar.js",
  "./src/ui/views/settings/name.js",
  "./src/ui/views/settings/rhythm.js",
  "./src/ui/views/settings/supportRanks.js",
  "./src/ui/views/settings/install.js",
  "./src/ui/views/settings/data.js",
  "./src/ui/views/settings/about.js",
  "./src/ui/views/settings/account.js",
  "./src/ui/views/settings/recoveryPin.js",
  "./src/ui/views/settings/_shared.js",
  "./src/store/dateUtil.js",
  "./src/store/quarterUtil.js",
  "./src/store/uuid.js",
  "./src/store/piiGuard.js",
  "./src/store/cadence.js",
  "./src/store/actionText.js",
  "./src/store/icsBuilder.js",
  "./src/store/validators.js",
  "./src/store/migrate.js",
  "./src/store/supportRank.js",
  "./src/store/localStorageDataStore.js",
  "./src/store/httpDataStore.js",
  "./src/store/mockAuthStore.js",
  "./src/store/migrationMock.js",
  "./src/store/contract.v3.js",
  "./src/store/config.js",
  "./src/store/supabaseRestClient.js",
  "./src/store/supabaseDataStore.js",
  "./src/store/supabaseAuthStore.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon-180.png",
  "./icons/favicon-48.png",
  "./icons/favicon-32.png",
  "./icons/favicon-16.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return; // never proxy a remote origin

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
