// THE COMPOSITION ROOT. The one file that decides which DataStore/AuthStore
// adapters the whole app runs against. Every other module receives `ctx`
// and never touches localStorage/JSON/fetch itself (frontend-spec.md
// section 0 and section 9, the write gate; contract.v3.js extends the gate
// to require a live session too).
//
// MODE SWITCH (integration-overview.md section 5), DataStore only:
// The default is LOCAL mode (LocalStorageDataStore). To activate HTTP mode,
// set window.__THROUGHLINE_CONFIG__ BEFORE this module loads (see
// src/store/config.js for the full reference).
//
// v3 AUTH (frontend-spec-v3.md, THL-CONTRACT-v3): AuthStore is a SEPARATE,
// ALWAYS-ON gate layered on top of whichever DataStore mode is active.
// MockAuthStore stands in for Edelgard's real SupabaseAuthStore; nothing
// else in this file (or any screen) imports MockAuthStore directly except
// this one composition-root wire, matching the same seam discipline as the
// DataStore. The v2.1 email/password HTTP-mode login screen (showLoginForm)
// is RETIRED this round: THL-CONTRACT-v3 mandates username-only auth with
// no email field anywhere, which supersedes that old ad hoc screen outright
// (a contract-driven removal, not a scope-creep decision; flagged loudly in
// the build report).
import { STORE_MODE, API_BASE, SUPABASE_URL, SUPABASE_ANON_KEY } from "./store/config.js";
import { LocalStorageDataStore } from "./store/localStorageDataStore.js";
import { HttpDataStore } from "./store/httpDataStore.js";
import { truncate8 } from "./store/migrate.js";
import { MockAuthStore } from "./store/mockAuthStore.js";
import { SupabaseRestClient } from "./store/supabaseRestClient.js";
import { SupabaseDataStore } from "./store/supabaseDataStore.js";
import { SupabaseAuthStore } from "./store/supabaseAuthStore.js";
import { mountAnnouncer, announce } from "./ui/components/announcer.js";
import { renderNav } from "./ui/components/nav.js";
import { mountAddMenu, closeAddMenu } from "./ui/components/addMenu.js";
import { mountSyncChip, refreshSyncChipDisplay } from "./ui/components/syncChip.js";
import { APP_NAME, CONTEXTUAL_ACTION } from "./ui/constants.js";
import { escapeHtml, isDesktopWidth, watchDesktopBreakpoint } from "./ui/dom.js";
import { initKeyboardAwareViewport } from "./ui/viewportKeyboard.js";

import * as todayView from "./ui/views/today.js";
import * as partnersView from "./ui/views/partners.js";
import * as partnerFormView from "./ui/views/partnerForm.js";
import * as partnerCardView from "./ui/views/partnerCard.js";
import * as interactionFormView from "./ui/views/interactionForm.js";
import * as activityFormView from "./ui/views/activityForm.js";
import * as activityNoteView from "./ui/views/activityNote.js";
import * as logView from "./ui/views/log.js";
import * as onboardingView from "./ui/views/onboarding.js";
import * as eventsView from "./ui/views/events.js";
import * as eventFormView from "./ui/views/eventForm.js";
import * as eventCardView from "./ui/views/eventCard.js";
import * as migrationReviewView from "./ui/views/migrationReview.js";
import * as signInView from "./ui/views/auth/signIn.js";
import * as signUpView from "./ui/views/auth/signUp.js";
import * as resetView from "./ui/views/auth/reset.js";

import * as settingsLandingView from "./ui/views/settings/landing.js";
import * as settingsBackupView from "./ui/views/settings/backup.js";
import * as settingsCalendarView from "./ui/views/settings/calendar.js";
import * as settingsNameView from "./ui/views/settings/name.js";
import * as settingsRhythmView from "./ui/views/settings/rhythm.js";
import * as settingsSupportRanksView from "./ui/views/settings/supportRanks.js"; // v2.1 D1
import * as settingsInstallView from "./ui/views/settings/install.js";
import * as settingsDataView from "./ui/views/settings/data.js";
import * as settingsAboutView from "./ui/views/settings/about.js";
import * as settingsAccountView from "./ui/views/settings/account.js"; // v3 NEW
import * as settingsRecoveryPinView from "./ui/views/settings/recoveryPin.js"; // v3 NEW

const SETTINGS_PAGES = {
  account: settingsAccountView, // v3 NEW
  "recovery-pin": settingsRecoveryPinView, // v3 NEW
  backup: settingsBackupView,
  calendar: settingsCalendarView,
  name: settingsNameView,
  rhythm: settingsRhythmView,
  "support-ranks": settingsSupportRanksView, // v2.1 D1
  install: settingsInstallView,
  data: settingsDataView,
  about: settingsAboutView,
};

const AUTH_ROUTES = { signin: signInView, signup: signUpView, reset: resetView };

// M4 fix (Frederick's v3 replacement gate, must-fix round): an upgrading v2
// user's first sight of v3 is the sign-in wall, with zero acknowledgment
// their real partner data is still sitting on this device. This detector is
// the composition root's own one-time check of that fact, read ONCE here
// (never from a view file, which would break the write-gate discipline
// every screen already follows) and handed down through ctx as a plain
// boolean so signIn.js only ever reads ctx, never localStorage. Matches the
// SAME storage key LocalStorageDataStore itself writes to (STORAGE_KEY,
// "throughline:v1:store", named for the v1 era but unchanged in spelling
// through every later schema bump since); non-empty contacts is treated as
// "yes, there is real work here," regardless of which schemaVersion it is
// currently stamped at.
function detectPreexistingLocalData() {
  try {
    const raw = localStorage.getItem("throughline:v1:store");
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.contacts) && parsed.contacts.length > 0;
  } catch {
    return false; // malformed or inaccessible storage reads as "nothing to reassure about," never a crash
  }
}

// v3 phone-auth-fix: start tracking the real, keyboard-aware visible height
// as early as the module can run, well before boot() renders the first
// screen a signed-out visitor sees (the sign-in card). See
// viewportKeyboard.js's own header for the full story on why this exists.
initKeyboardAwareViewport();

// Construct the adapter PAIR based on the mode config. "supabase" is the
// only mode where AuthStore is real too (Edelgard's SupabaseAuthStore);
// "local" and "http" both still gate on the mock username-based AuthStore
// (ADJ-2, edelgard-v3-integration.md: the old HTTP backend's own email
// login is contract-retired, not resurrected).
let store;
let authStore;
if (STORE_MODE === "supabase") {
  const supabaseClient = new SupabaseRestClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY });
  store = new SupabaseDataStore(supabaseClient);
  authStore = new SupabaseAuthStore(supabaseClient);
} else if (STORE_MODE === "http") {
  store = new HttpDataStore(API_BASE);
  authStore = new MockAuthStore();
} else {
  store = new LocalStorageDataStore();
  authStore = new MockAuthStore();
}

const ctx = {
  store,
  authStore,
  announce,
  navigate(hash) {
    window.location.hash = hash;
  },
  settings: null,
  session: null, // AccountInfo | null, kept current by authStore.subscribeAuth
  pendingMigration: null, // set by signIn.js right before navigating to #/migration-review
  // M4: computed once, here, at composition-root construction time (not
  // re-checked live). The sign-in wall a fresh page load renders is exactly
  // the moment this needs to answer for, and it does not need to react to
  // later in-session storage changes for that one screen to stay honest.
  hasPreexistingLocalData: detectPreexistingLocalData(),
  suppressAutoRefresh: false,
  async withLocalMutation(fn) {
    ctx.suppressAutoRefresh = true;
    try {
      return await fn();
    } finally {
      // Release on the next tick so the store's own notify (fired synchronously
      // inside the write methods) is not mistaken for an external change.
      setTimeout(() => { ctx.suppressAutoRefresh = false; }, 0);
    }
  },
  /** v3: called once by signUp.js's vault beat, right before it navigates to
   *  Today, to seed the migration-detection baseline for THIS brand-new
   *  account (a clean upload, per frontend-spec-v3.md section 4). */
  async completeSignup() {
    const account = await authStore.getSession();
    if (!account) return;
    // D4 fix (v3 desktop-fix round, Edelgard): THL-CONTRACT-v3's own
    // AccountInfo.username comment says the username "also seeds
    // Settings.userName at signup," but nothing anywhere actually did
    // this: defaultSettings() ships userName: "You" as a placeholder
    // (a real, honest default from the pre-accounts v1/v2 era, back when
    // Settings > Name was the only way to personalize the greeting, before
    // a real chosen username ever existed to seed it from). With no
    // seeding wired, EVERY v3 signup landed on Today still showing that
    // untouched placeholder, and COPY.todayGreeting interpolated it
    // exactly like a real name: "Here's what's due, You." (confirmed live,
    // reproduced with a fresh throwaway signup account before this fix).
    // Seeded here, for every STORE_MODE (not gated behind the mock-only
    // markSeeded check below, since a real Supabase account needs this
    // too), truncated to INV-8's 1..8-code-point ceiling with the exact
    // truncate8 helper migrate.js already uses for its own non-empty-
    // fallback case, so a long username degrades the same documented way
    // a long v1 currentUser value already did, not a new rule.
    //
    // SELF-CAUGHT (found by the full suite sweep, not previously named):
    // this write MUST be wrapped in ctx.withLocalMutation, matching the
    // exact discipline repairPlaceholderUserName already uses below. Left
    // unwrapped on the first pass, this fired store.subscribe()'s listener
    // synchronously (settings write -> _notify -> the generic subscriber
    // in boot(), suppressAutoRefresh false), which calls dispatch() WHILE
    // still on #/signup and still signed in, i.e. before signUp.js's own
    // signOut()+navigate("#/signin?created=1") sequence below has run. That
    // premature dispatch redirected to #/onboarding (a fresh signup has no
    // onboardedAt yet) and raced with the real navigation, and the visible
    // symptom was the sign-in confirmation banner never showing (a real,
    // reproduced regression this exact suite sweep caught: verify_v3_flows
    // dropped from 27/27 to 26/27 the moment this line existed unwrapped).
    // Wrapping suppresses that auto-dispatch for the duration of the write,
    // the same way every other view's saveSettings call already does.
    // M5 fix (Frederick's v3 replacement gate, must-fix round, real data
    // loss): this write used to be UNCONDITIONAL, which stomped a real,
    // already-typed display name on every single account ever created on
    // this device, not just a genuinely fresh one. Reproduced live:
    // "Niko" (typed into Settings > Name back on v2) became "navigato" the
    // moment an upgrading user created their v3 account, then "stranger" the
    // next time, forever, because nothing ever stopped this line from firing
    // again. repairPlaceholderUserName twelve lines below already gets this
    // right (it only touches the literal "You" default); this guard gives
    // completeSignup() the exact same care, checked here rather than baked
    // into the write itself so the SELF-CAUGHT withLocalMutation wrapping
    // below (still needed, still true, see the paragraph above) only ever
    // runs when there is actually something safe to seed.
    const currentUserName = (await store.getSettings()).userName;
    if (!currentUserName || currentUserName === "You") {
      await ctx.withLocalMutation(() => store.saveSettings({ userName: truncate8(account.username) }));
    }
    // markSeeded is an ADDITIVE mock-only helper; see the matching guard
    // and comment in signIn.js's afterSuccessfulSignIn.
    if (typeof authStore.markSeeded !== "function") return;
    await authStore.markSeeded(account.username);
    const { saveReferenceSnapshot } = await import("./store/migrationMock.js");
    const [contacts, archived] = await Promise.all([
      store.listContacts({ status: "active" }),
      store.listContacts({ status: "archived" }),
    ]);
    saveReferenceSnapshot(account.username, [...contacts, ...archived]);
  },
  deferredInstallPrompt: null,
  isStandalone() {
    return (
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true
    );
  },
  storeMode: STORE_MODE,
};

const routes = {
  today: todayView,
  partners: partnersView,
  log: logView,
  onboarding: onboardingView,
  events: eventsView,
  "migration-review": migrationReviewView,
};

let currentUnmount = null;

/**
 * Splits the hash into { route, params, query }. The query string is parsed
 * ONCE, here, and NEVER glued onto a param (Frederick WATCH 14).
 */
function parseHash() {
  const raw = (window.location.hash || "#/today").replace(/^#\/?/, "");
  const [pathPart, queryString] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const query = {};
  if (queryString) {
    for (const pair of queryString.split("&")) {
      if (!pair) continue;
      const [k, v] = pair.split("=");
      query[decodeURIComponent(k)] = v !== undefined ? decodeURIComponent(v) : "";
    }
  }
  return { route: parts[0] || "today", params: parts.slice(1), query };
}

/** Resolves which view module mounts for the current route, and the clean params it gets. */
function resolveRoute(route, params, query) {
  if (route === "partners") {
    if (params.length === 0) return { mod: partnersView, params: [] };
    if (params[0] === "new") return { mod: partnerFormView, params: ["new"] };
    if (params[1] === "edit") return { mod: partnerFormView, params: [params[0]] };
    if (query.restore === "1") return { mod: partnerFormView, params: [params[0]] };
    return { mod: partnerCardView, params: [params[0]] };
  }
  if (route === "events") {
    if (params.length === 0) return { mod: eventsView, params: [] };
    if (params[0] === "new") return { mod: eventFormView, params: ["new"] };
    if (params[1] === "edit") return { mod: eventFormView, params: [params[0]] };
    return { mod: eventCardView, params: [params[0]] };
  }
  if (route === "interaction" && params[0] === "new") {
    return { mod: interactionFormView, params: [] };
  }
  if (route === "activity" && params[0] === "new") {
    return { mod: activityFormView, params: [] };
  }
  if (route === "activity" && params.length === 2 && params[1] === "note") {
    return { mod: activityNoteView, params: [params[0]] };
  }
  if (route === "settings") {
    const section = params[0];
    return { mod: SETTINGS_PAGES[section] || settingsLandingView, params: [] };
  }
  return { mod: routes[route] || todayView, params };
}

/** v3 (section 5.2, N3): the desktop contextual action button's per-page
 *  label + destination. Returns null where no contextual action makes sense
 *  (forms, auth, onboarding, migration review).
 *
 *  v3 DESKTOP-STRETCH addendum (ruling item 5): Niko's ruling requires this
 *  button "present and uniform on EVERY app page," naming the five rail
 *  destinations explicitly (Today, Partners, Events, Archive, Settings).
 *  Settings used to fall through to null (frontend-spec-v3.md section 5.2
 *  never gave it its own contextual label, there being no obvious single
 *  "add" action from inside Settings). Rather than invent new button copy
 *  (THL-CONTRACT-v3's copy is frozen, and this label isn't even part of
 *  that contract, it is app.js's own CONTEXTUAL_ACTION map), Settings reuses
 *  the exact same "Log an interaction" label + destination Today already
 *  uses: it is the one action that makes sense from literally anywhere in
 *  the app, and it means zero new strings anywhere. */
function computeContextualAction(route, mod, params) {
  if (route === "today") return CONTEXTUAL_ACTION.today;
  if (route === "partners") {
    if (mod === partnerCardView) return { label: CONTEXTUAL_ACTION["partner-card"].label, href: CONTEXTUAL_ACTION["partner-card"].hrefFor(params[0]) };
    return CONTEXTUAL_ACTION.partners;
  }
  if (route === "events") return CONTEXTUAL_ACTION.events;
  if (route === "log") return CONTEXTUAL_ACTION.log;
  if (route === "settings") return CONTEXTUAL_ACTION.today;
  return null;
}

async function dispatch() {
  const { route, params, query } = parseHash();
  const main = document.getElementById("app-main");
  const header = document.getElementById("app-header-wrap");
  const navWrap = document.getElementById("nav-wrap");
  const listRail = document.getElementById("desktop-list-rail");
  // v3 DESKTOP-STRETCH: "center-shell" is the one signal base.css needs to
  // tell the two pre-login-shaped screens (real auth routes, and
  // onboarding) apart from every real in-app screen. Everywhere else the
  // shell is now wide and left-anchored (Niko's ruling); these two stay the
  // old centered card, since a rail-less wizard/login card centered on the
  // page reads right and a rail-less wizard card shoved toward the left
  // third of a 2560px monitor does not. Toggled (not just added) so a stale
  // class can never survive past the route that set it.
  const desktopBody = document.getElementById("desktop-body");

  // A route change always closes the Add pop-menu first (defensive; in the
  // normal flow the menu already closes itself before navigating).
  closeAddMenu();

  // ---- v3 auth gate (contract.v3.js: "Signed-out, the app renders ONLY
  // the auth screens"). Checked BEFORE anything else, including the "more"
  // bookmark redirect and the onboarding gate, both of which assume a live
  // session. ----
  if (!ctx.session) {
    if (!AUTH_ROUTES[route]) {
      window.location.hash = "#/signin";
      return;
    }
    if (currentUnmount) {
      try { currentUnmount(); } catch { /* view had nothing to clean up */ }
      currentUnmount = null;
    }
    header.style.display = "none";
    navWrap.style.display = "none";
    navWrap.innerHTML = "";
    listRail.innerHTML = "";
    desktopBody.classList.add("center-shell"); // v3 DESKTOP-STRETCH, ruling item 6
    document.title = `${route === "signup" ? "Create your account" : route === "reset" ? "Reset your password" : "Sign in"} · ${APP_NAME}`;
    main.innerHTML = "";
    const unmount = await AUTH_ROUTES[route].mount(main, ctx, params, { query });
    currentUnmount = typeof unmount === "function" ? unmount : null;
    // v3 phone-auth-fix (2026-07-28), self-caught while wiring the sign-in
    // username-prefill friction fix: this used to focus the heading
    // UNCONDITIONALLY, which silently stole focus back from whatever the
    // view's OWN mount() had just focused a moment earlier (every auth
    // view ends its mount() with a deliberate `.focus()` call on its first
    // real field, e.g. signIn.js's new "prefilled, so jump straight to
    // password" behavior). Both focus calls run in the same tick, so the
    // heading always won, meaning NONE of the views' own field auto-focus
    // has actually been reaching the field since this line first shipped;
    // confirmed live (a fresh #/signin mount left document.activeElement on
    // the heading, not #si-username). Now this only falls back to the
    // heading when the view left focus untouched (still inside main, e.g.
    // document.body), so a view's own, more specific focus choice always
    // wins, and screens that focus nothing still get the heading announced
    // exactly as before.
    if (!main.contains(document.activeElement)) {
      const h1 = main.querySelector("h1");
      if (h1) { h1.setAttribute("tabindex", "-1"); h1.focus(); }
    }
    return;
  }

  // Signed in: signin/reset are dead ends once authed (redirect home).
  // #/signup is DELIBERATELY excluded: its own beat-2 vault reveal needs to
  // keep rendering for exactly one screen even though signUp() already
  // established the session (see signUp.js's file header for why).
  if (route === "signin" || route === "reset") {
    window.location.hash = "#/today";
    return;
  }

  // Kind to old bookmarks (section 8): #/more -> #/settings.
  if (route === "more") {
    window.location.hash = "#/settings";
    return;
  }

  // Gate: unonboarded users land on onboarding first, no matter what hash they hit,
  // except onboarding itself and the always-available skip target.
  if (route !== "onboarding" && route !== "migration-review" && !ctx.settings.onboardedAt) {
    window.location.hash = "#/onboarding";
    return;
  }

  if (currentUnmount) {
    try { currentUnmount(); } catch { /* view had nothing to clean up */ }
    currentUnmount = null;
  }

  header.style.display = route === "onboarding" ? "none" : "";
  navWrap.style.display = route === "onboarding" ? "none" : "";
  // v3 DESKTOP-STRETCH, ruling item 6: onboarding gets the SAME centered-card
  // treatment as the real auth routes above (self-correcting every dispatch:
  // "on" for onboarding, "off" for every other signed-in route, so this can
  // never stick around past the screen that needed it).
  desktopBody.classList.toggle("center-shell", route === "onboarding");

  const { mod, params: mountParams } = resolveRoute(route, params, query);
  const contextualAction = route === "onboarding" ? null : computeContextualAction(route, mod, mountParams);
  navWrap.innerHTML = route === "onboarding" ? "" : renderNav(route, { addMenuOpen: false, contextualAction, account: ctx.session });
  refreshSyncChipDisplay(); // repaint the freshly-rendered rail's sync dot immediately

  document.title = `${titleFor(route)} · ${APP_NAME}`;

  main.innerHTML = "";
  const unmount = await mod.mount(main, ctx, mountParams, { query });
  currentUnmount = typeof unmount === "function" ? unmount : null;

  // v3 (section 5.4/5.6): the desktop master-detail list rail, populated by
  // whichever section owns it; cleared for every other route. Each
  // mountListRail() itself no-ops (and clears) below the desktop breakpoint,
  // so this call is always safe to make.
  if (route === "partners") {
    await partnersView.mountListRail(listRail, ctx, mod === partnerCardView ? mountParams[0] : null);
  } else if (route === "events") {
    await eventsView.mountListRail(listRail, ctx, mod === eventCardView ? mountParams[0] : null);
  } else if (route === "settings") {
    await settingsLandingView.mountListRail(listRail, ctx, params[0] || null);
  } else {
    listRail.innerHTML = "";
  }

  // Move focus to the new screen's heading for predictable, non-jarring
  // navigation (never leaves focus stranded on the old tab link).
  const h1 = main.querySelector("h1");
  if (h1) {
    h1.setAttribute("tabindex", "-1");
    h1.focus({ preventScroll: false });
  }
}

function titleFor(route) {
  return {
    today: "Today",
    partners: "Partners",
    interaction: "Log an interaction",
    activity: "Activity",
    log: "Archive",
    events: "Events",
    settings: "Settings",
    onboarding: "Welcome",
    "migration-review": "Review your data",
  }[route] || "Throughline";
}

async function refreshSettingsAndChip() {
  ctx.settings = await store.getSettings();
}

/**
 * D4 fix, the repair half (v3 desktop-fix round, Edelgard). completeSignup()
 * closes the gap for every NEW signup from here on, but it never runs for
 * an account created before this fix (e.g. Niko's own live v3 trial
 * account), whose settings.userName is already persisted as the untouched
 * "You" placeholder. Rather than leave that account showing "Here's what's
 * due, You." forever unless someone happens to visit Settings > Name, do
 * the repair the moment a real session and its settings are both in hand:
 * if userName is still exactly the unset default AND the account's own
 * username is a real, different value, adopt it, the same correction
 * completeSignup() would have made at signup time had this fix shipped
 * then. Deliberately checks the LITERAL "You" default value, not "any short
 * name," to stay narrow.
 *
 * NAMED LIMITATION, not silently glossed over: this heuristic cannot tell
 * "never touched" apart from "a user deliberately typed You into Settings >
 * Name" (free text, 1..8 code points, INV-8 allows it), since both leave
 * settings.userName holding the exact same string. In the everyday case
 * (an account stuck on the untouched default) this repairs once and then
 * stays quiet forever, because the repaired value is the account's own
 * username, not "You" again. But if someone LATER deliberately renames
 * themselves back to the literal word "You," the NEXT boot or sign-in would
 * repair it away again, since nothing distinguishes that from the original
 * unset state. Fixing that for real needs a dedicated "has userName ever
 * been explicitly set" marker (the same nullable-timestamp pattern
 * `onboardedAt`/`lastBackupAt` already use), which touches defaultSettings,
 * every write site, and potentially the Supabase column mapping; a bigger
 * surface than this round's actual, confirmed bug warrants. Left as a named
 * gap rather than either overclaiming full correctness or over-building for
 * a scenario nobody hit.
 */
async function repairPlaceholderUserName() {
  if (!ctx.session || !ctx.settings) return;
  if (ctx.settings.userName !== "You") return;
  const uname = ctx.session.username;
  if (!uname || uname === "You") return;
  // Wrapped in withLocalMutation (matching settings/name.js's own save
  // pattern): the SECOND call site for this repair runs from inside
  // authStore.subscribeAuth's callback, which by then always runs AFTER
  // boot() has already registered store.subscribe(). An unwrapped write
  // here would fire that subscriber's own auto-dispatch() synchronously,
  // mid-callback, on whatever route the hash still shows (e.g. still
  // "#/signin" during a sign-in), which is exactly the premature-dispatch
  // race the SELF-CAUGHT bug in this same callback already fixed once for
  // a different trigger; suppressing it here closes the same class of race
  // for this new write rather than reopening it.
  await ctx.withLocalMutation(() => store.saveSettings({ userName: truncate8(uname) }));
  ctx.settings = await store.getSettings();
}

async function boot() {
  const bootEl = document.getElementById("boot-state");

  // SF-C fix, the ordering half (found while fixing session persistence,
  // not previously named): SupabaseDataStore.init() reads THIS ACCOUNT's
  // own workspace_members row (RLS-scoped to auth.uid()), so unlike local
  // mode it has nothing to authenticate with until a session exists.
  // Calling it before a session is resolved throws unconditionally (there
  // is no local cache for this adapter to hydrate ahead of auth); since
  // boot() had no session yet on EVERY load before SF-C's persistence fix,
  // this meant Supabase mode could never even reach the sign-in screen, a
  // hard boot failure, not the graceful "drop to sign-in" SF-C's own
  // write-up assumed. Resolved by branching on STORE_MODE: local/http mode
  // keeps its original unconditional-init behavior byte-for-byte (below);
  // Supabase mode resolves the session FIRST (this is where the new
  // restore-from-persisted-refresh-token path runs) and only calls init()
  // once a session actually came back.
  if (STORE_MODE === "supabase") {
    ctx.session = await authStore.getSession();
    if (ctx.session) {
      try {
        await store.init();
      } catch {
        // A session GoTrue still considers valid but with no matching
        // workspace row (should not happen outside a corrupted account)
        // must not crash boot(); fall back to a clean signed-out state
        // instead (the honest re-auth UX SF-C asks for).
        ctx.session = null;
      }
    }
  } else {
    // The DataStore hydrates local-first, REGARDLESS of auth state: this
    // device's local cache is what the migration check diffs against the
    // instant a session appears, and the v2.1-shipped local mode never
    // depended on auth in the first place.
    await store.init();
    ctx.session = await authStore.getSession();
  }

  if (store.hydrateNotice) {
    const notice = document.createElement("div");
    notice.className = "nudge-card";
    notice.setAttribute("role", "status");
    notice.innerHTML = `<p>${escapeHtml(store.hydrateNotice)}</p>`;
    document.body.insertBefore(notice, document.body.firstChild);
  }

  ctx.settings = ctx.session ? await store.getSettings() : null;
  await repairPlaceholderUserName();

  bootEl.remove();
  document.getElementById("app-root").style.display = "";

  mountAnnouncer(document.getElementById("live-region"));
  mountAddMenu(document.getElementById("add-menu-root"), ctx);
  await mountSyncChip(document.getElementById("sync-chip-root"), store);

  window.addEventListener("hashchange", dispatch);
  await dispatch();

  store.subscribe(() => {
    refreshSettingsAndChip();
    if (ctx.suppressAutoRefresh) return;
    dispatch();
  });

  // Every session change (sign-in, sign-up, sign-out, a future session
  // expiry) flips ctx.session/ctx.settings here, so the SAME router that
  // gates Signed-out -> auth-only also gates the reverse transition, with
  // no separate code path to keep in sync.
  //
  // EXCEPTION, deliberate: while the CURRENT hash is #/signin or #/signup,
  // this callback updates state but does NOT also call dispatch(). Both of
  // those screens already drive their own explicit ctx.navigate() after
  // sign-in success (signIn.js runs its own migration-detection logic
  // first) or after the sign-up vault beat is dismissed (signUp.js). If
  // this generic callback also auto-dispatched at the exact moment the
  // session flips (a real race: MockAuthStore's synchronous _notify() call
  // resolves BEFORE signIn()'s own returned promise, so this callback's
  // continuation runs first), the router would independently redirect
  // #/signin -> #/today a beat before signIn.js's own navigate() call
  // lands, producing a visible flash through Today before the real
  // destination (#/today OR #/migration-review) settles, and would
  // outright stomp signUp.js's in-memory vault-reveal beat (which never
  // changes the hash on purpose; see that file's header). Sign-OUT, from
  // any other screen, is UNAFFECTED and still auto-redirects correctly.
  authStore.subscribeAuth(async (account) => {
    // SELF-CAUGHT (found while building SF-A's own regression test, not
    // previously named): the currentRoute check below MUST run BEFORE any
    // `await`, captured at the exact synchronous moment _notify() invoked
    // this callback. The previous version read parseHash().route LAST,
    // after this function's own awaits (getSettings(), and now the
    // supabase init() block); since signIn.js's afterSuccessfulSignIn()
    // does SEVERAL of its own awaits before it calls ctx.navigate(), the
    // relative timing of "this callback's awaits finish" vs "navigate()
    // runs" is NOT guaranteed by the language, it depends on how many
    // microtask ticks each side happens to take. When this callback's own
    // awaits resolved AFTER navigate() had already fired (a real,
    // reproduced ordering, not theoretical: my SF-A regression test's own
    // listener-count probe caught it), currentRoute read as the ALREADY-
    // NAVIGATED-TO route (not "signin"/"signup" anymore), so this callback
    // called dispatch() a SECOND time on top of the hashchange-triggered
    // one, double-mounting the destination view (two independent `state`
    // closures, two independent event listeners, for one navigation).
    // Capturing it synchronously, first thing, makes the skip condition
    // depend only on the route AT THE MOMENT THE SESSION FLIPPED, exactly
    // matching the comment's own stated intent, with no race window left.
    const routeAtNotifyTime = parseHash().route;
    ctx.session = account;
    if (account && STORE_MODE === "supabase" && !store.initialized) {
      // SF-C's other half: a session that arrives from a FRESH sign-in
      // (never went through boot()'s restore path, e.g. this is the very
      // first sign-in of the page load) still needs init() run once before
      // any store method is callable (init() resolves this account's own
      // workspace_members row). Cheap to call again later: init() caches
      // its own in-flight/resolved promise, so this is a genuine no-op on
      // every subsequent session change once it has already run.
      try {
        await store.init();
      } catch {
        // A session GoTrue considers valid but with no matching workspace
        // row must not wedge the UI with ctx.session set over an
        // uninitialized store; fail back to signed-out instead.
        ctx.session = null;
        await authStore.signOut().catch(() => {});
      }
    }
    ctx.settings = ctx.session ? await store.getSettings() : null;
    await repairPlaceholderUserName();
    if (routeAtNotifyTime === "signin" || routeAtNotifyTime === "signup") return;
    dispatch();
  });

  // v3 (section 5): a live window resize across the desktop breakpoint
  // reflows correctly, not just a fresh boot at a given width. Every view
  // that reads isDesktopWidth() at mount time (today/partners/events/
  // settings/partnerCard) gets a clean re-mount here rather than each
  // wiring its own resize listener.
  watchDesktopBreakpoint(() => dispatch());

  setupInstallPrompt();
  registerServiceWorker();
}

function setupInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    ctx.deferredInstallPrompt = e;
  });
  window.addEventListener("appinstalled", () => {
    ctx.deferredInstallPrompt = null;
  });
}

function registerServiceWorker() {
  // M6 fix (Frederick's v3 replacement gate, must-fix round): sw.js is
  // cache-first, which means the first load after a real deploy still shows
  // the OUTGOING shell (see sw.js's own corrected header note for the full
  // why). Left alone, a navigator on a home-screen PWA has no "reload"
  // gesture to reach for, so this update sat one full launch behind forever
  // unless someone happened to force-close and reopen the app twice. This
  // listener closes that gap FROM HERE ON: once this exact build's own
  // registerServiceWorker() has run (meaning THIS code, with this listener,
  // is what is currently controlling the page), the day a NEWER worker
  // claims this same open page, that is a sure sign the page in front of the
  // user is already stale, so reload it, automatically, exactly once.
  //
  // hadController is what tells "a newer worker just took over FROM an
  // older one" (reload, there is something stale to replace) apart from
  // "this is this page's very first-ever install" (navigator.serviceWorker.
  // controller starts null on a brand-new install, so its own activation
  // later firing controllerchange must NOT reload a page that was never
  // showing anything stale in the first place). The reloading flag is the
  // one-shot guard: without it, a reload that itself re-registers and
  // re-attaches this same listener, combined with any further worker
  // activity, could in principle fire this callback again and loop.
  if ("serviceWorker" in navigator) {
    let reloading = false;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Throughline: service worker registration failed.", err);
    });
  }
}

boot();
