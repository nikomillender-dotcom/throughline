// THE COMPOSITION ROOT. The one file that decides which DataStore adapter
// the whole app runs against. Every other module receives `ctx.store` and
// never touches localStorage/JSON/fetch itself (frontend-spec.md section 0
// and section 9, the write gate).
//
// MODE SWITCH (integration-overview.md section 5):
// The default is LOCAL mode (LocalStorageDataStore). Niko's static PWA
// deploy to a phone has no backend and must remain byte-equivalent in
// behavior to what he accepted. To activate HTTP mode, set the global
// window.__THROUGHLINE_CONFIG__ BEFORE this module loads:
//
//   <script>
//     window.__THROUGHLINE_CONFIG__ = {
//       mode: "http",
//       apiBase: "http://localhost:4790"
//     };
//   </script>
//
// See src/store/config.js for the full config reference.
//
// v2 ROUTER NOTE (frontend-spec-v2.md section 11): #/partners/:id now mounts
// the character card (was the edit form); #/partners/:id/edit mounts the
// form; #/capture is retired. parseHash now splits the query string off
// BEFORE using a param as an id (Frederick WATCH 14: the v1 parseHash glued
// "?focus=history" onto the id instead of dropping it).

import { STORE_MODE, API_BASE } from "./store/config.js";
import { LocalStorageDataStore } from "./store/localStorageDataStore.js";
import { HttpDataStore } from "./store/httpDataStore.js";
import { mountAnnouncer, announce } from "./ui/components/announcer.js";
import { renderNav } from "./ui/components/nav.js";
import { mountAddMenu, closeAddMenu } from "./ui/components/addMenu.js";
import { APP_NAME } from "./ui/constants.js";
import { escapeHtml } from "./ui/dom.js";

import * as todayView from "./ui/views/today.js";
import * as partnersView from "./ui/views/partners.js";
import * as partnerFormView from "./ui/views/partnerForm.js";
import * as partnerCardView from "./ui/views/partnerCard.js";
import * as interactionFormView from "./ui/views/interactionForm.js";
import * as activityFormView from "./ui/views/activityForm.js";
import * as activityNoteView from "./ui/views/activityNote.js";
import * as logView from "./ui/views/log.js";
import * as onboardingView from "./ui/views/onboarding.js";

import * as settingsLandingView from "./ui/views/settings/landing.js";
import * as settingsBackupView from "./ui/views/settings/backup.js";
import * as settingsCalendarView from "./ui/views/settings/calendar.js";
import * as settingsNameView from "./ui/views/settings/name.js";
import * as settingsRhythmView from "./ui/views/settings/rhythm.js";
import * as settingsSupportRanksView from "./ui/views/settings/supportRanks.js"; // v2.1 D1
import * as settingsInstallView from "./ui/views/settings/install.js";
import * as settingsDataView from "./ui/views/settings/data.js";
import * as settingsAboutView from "./ui/views/settings/about.js";

const SETTINGS_PAGES = {
  backup: settingsBackupView,
  calendar: settingsCalendarView,
  name: settingsNameView,
  rhythm: settingsRhythmView,
  "support-ranks": settingsSupportRanksView, // v2.1 D1
  install: settingsInstallView,
  data: settingsDataView,
  about: settingsAboutView,
};

// Construct the adapter based on the mode config
const store =
  STORE_MODE === "http"
    ? new HttpDataStore(API_BASE)
    : new LocalStorageDataStore();

const ctx = {
  store,
  announce,
  navigate(hash) {
    window.location.hash = hash;
  },
  settings: null,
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

async function dispatch() {
  const { route, params, query } = parseHash();
  const main = document.getElementById("app-main");
  const header = document.getElementById("app-header-wrap");
  const navWrap = document.getElementById("nav-wrap");

  // A route change always closes the Add pop-menu first (defensive; in the
  // normal flow the menu already closes itself before navigating).
  closeAddMenu();

  // Kind to old bookmarks (section 8): #/more -> #/settings.
  if (route === "more") {
    window.location.hash = "#/settings";
    return;
  }

  // Gate: unonboarded users land on onboarding first, no matter what hash they hit,
  // except onboarding itself and the always-available skip target.
  if (route !== "onboarding" && !ctx.settings.onboardedAt) {
    window.location.hash = "#/onboarding";
    return;
  }

  if (currentUnmount) {
    try { currentUnmount(); } catch { /* view had nothing to clean up */ }
    currentUnmount = null;
  }

  header.style.display = route === "onboarding" ? "none" : "";
  navWrap.style.display = route === "onboarding" ? "none" : "";
  navWrap.innerHTML = route === "onboarding" ? "" : renderNav(route);

  document.title = `${titleFor(route)} · ${APP_NAME}`;

  const { mod, params: mountParams } = resolveRoute(route, params, query);

  main.innerHTML = "";
  const unmount = await mod.mount(main, ctx, mountParams, { query });
  currentUnmount = typeof unmount === "function" ? unmount : null;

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
    log: "Activity log",
    settings: "Settings",
    onboarding: "Welcome",
  }[route] || "Throughline";
}

function updateBackupChip() {
  const chip = document.getElementById("backup-chip");
  if (!chip) return;
  if (!ctx.settings.lastBackupAt) {
    chip.textContent = "Last backup: never";
    return;
  }
  const days = Math.floor((Date.now() - new Date(ctx.settings.lastBackupAt).getTime()) / 86400000);
  chip.textContent = days === 0 ? "Last backup: today" : `Last backup: ${days} day${days === 1 ? "" : "s"} ago`;
}

async function refreshSettingsAndChip() {
  ctx.settings = await store.getSettings();
  updateBackupChip();
}

// ---- Login UI (HTTP mode only) ----

function showLoginForm(bootEl) {
  bootEl.innerHTML = "";
  bootEl.setAttribute("role", "form");
  bootEl.setAttribute("aria-label", "Log in to Throughline");
  bootEl.className = "login-form-wrap";
  bootEl.innerHTML = `
    <div class="login-form">
      <h1>Throughline</h1>
      <p>Log in to get started.</p>
      <div class="field">
        <label for="login-email">Email</label>
        <input type="email" id="login-email" autocomplete="email" required>
      </div>
      <div class="field">
        <label for="login-password">Password</label>
        <input type="password" id="login-password" autocomplete="current-password" required>
      </div>
      <div id="login-error" class="field__error" role="alert"></div>
      <button class="btn btn--primary" id="login-submit" type="button">Log in</button>
    </div>
  `;

  const emailInput = bootEl.querySelector("#login-email");
  const passwordInput = bootEl.querySelector("#login-password");
  const submitBtn = bootEl.querySelector("#login-submit");
  const errorEl = bootEl.querySelector("#login-error");

  async function doLogin() {
    errorEl.textContent = "";
    submitBtn.disabled = true;
    submitBtn.textContent = "Logging in...";
    try {
      await store.login(emailInput.value.trim(), passwordInput.value);
      // Login succeeded; proceed to bootstrap
      bootEl.innerHTML = '<p role="status" aria-live="polite">Throughline is opening...</p>';
      bootEl.className = "boot-state";
      bootEl.removeAttribute("aria-label");
      await continueBootAfterAuth(bootEl);
    } catch (err) {
      errorEl.textContent = err.message || "Could not log in. Check your email and password.";
      submitBtn.disabled = false;
      submitBtn.textContent = "Log in";
      emailInput.focus();
    }
  }

  submitBtn.addEventListener("click", doLogin);
  bootEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doLogin();
  });
  emailInput.focus();
}

async function continueBootAfterAuth(bootEl) {
  await store.init();

  if (store.hydrateNotice) {
    const notice = document.createElement("div");
    notice.className = "nudge-card";
    notice.setAttribute("role", "status");
    notice.innerHTML = `<p>${escapeHtml(store.hydrateNotice)}</p>`;
    document.body.insertBefore(notice, document.body.firstChild);
  }

  // v2 leftover 5.1: one-time dismissible migration-result panel (HTTP only).
  // Shows after first-login migration if the server migrated trial data.
  if (store.lastMigrationResult) {
    const migPanel = document.createElement("div");
    migPanel.className = "nudge-card";
    migPanel.setAttribute("role", "status");
    const r = store.lastMigrationResult.result;
    // Handles both counts (numbers, per Frederick B1) and legacy arrays
    const val = (v) => typeof v === "number" ? v : (Array.isArray(v) ? v.length : 0);
    const counts = [];
    if (val(r.added)) counts.push(`${val(r.added)} added`);
    if (val(r.updated)) counts.push(`${val(r.updated)} updated`);
    if (val(r.conflicts)) counts.push(`${val(r.conflicts)} conflicts`);
    if (val(r.needsFix)) counts.push(`${val(r.needsFix)} need review`);
    const summary = counts.length ? ` (${counts.join(", ")})` : "";
    migPanel.innerHTML =
      `<p>We brought your trial data over${escapeHtml(summary)}.</p>` +
      `<button class="btn btn--sm" id="dismiss-migration">Got it</button>`;
    document.body.insertBefore(migPanel, document.body.firstChild);
    document.getElementById("dismiss-migration").addEventListener("click", () => {
      migPanel.remove();
      store.acknowledgeMigration();
    });
  }

  ctx.settings = await store.getSettings();

  bootEl.remove();
  document.getElementById("app-root").style.display = "";

  mountAnnouncer(document.getElementById("live-region"));
  mountAddMenu(document.getElementById("add-menu-root"), ctx);
  updateBackupChip();

  window.addEventListener("hashchange", dispatch);
  await dispatch();

  store.subscribe((event) => {
    refreshSettingsAndChip();
    if (ctx.suppressAutoRefresh) return;
    dispatch();
  });

  setupInstallPrompt();
  registerServiceWorker();
}

async function boot() {
  const bootEl = document.getElementById("boot-state");

  if (STORE_MODE === "http") {
    // HTTP mode: check if already authenticated (cookie from a previous
    // session). If yes, proceed to bootstrap. If not, show login form.
    try {
      const user = await store.me();
      if (user) {
        await continueBootAfterAuth(bootEl);
      } else {
        showLoginForm(bootEl);
      }
    } catch {
      showLoginForm(bootEl);
    }
  } else {
    // Local mode: original boot path, unchanged
    await store.init();

    if (store.hydrateNotice) {
      const notice = document.createElement("div");
      notice.className = "nudge-card";
      notice.setAttribute("role", "status");
      notice.innerHTML = `<p>${escapeHtml(store.hydrateNotice)}</p>`;
      document.body.insertBefore(notice, document.body.firstChild);
    }

    ctx.settings = await store.getSettings();

    bootEl.remove();
    document.getElementById("app-root").style.display = "";

    mountAnnouncer(document.getElementById("live-region"));
    mountAddMenu(document.getElementById("add-menu-root"), ctx);
    updateBackupChip();

    window.addEventListener("hashchange", dispatch);
    await dispatch();

    store.subscribe((event) => {
      refreshSettingsAndChip();
      if (ctx.suppressAutoRefresh) return;
      dispatch();
    });

    setupInstallPrompt();
    registerServiceWorker();
  }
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
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Throughline: service worker registration failed.", err);
    });
  }
}

boot();
