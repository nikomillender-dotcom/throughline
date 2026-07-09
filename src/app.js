// THE COMPOSITION ROOT. The one file that decides which DataStore adapter
// the whole app runs against. Every other module receives `ctx.store` and
// never touches localStorage/JSON/fetch itself (frontend-spec.md section 0
// and section 9, the write gate).
//
// To swap in Edelgard's future HTTP adapter: change ONE import below.
import { LocalStorageDataStore } from "./store/localStorageDataStore.js";
import { mountAnnouncer, announce } from "./ui/components/announcer.js";
import { renderNav } from "./ui/components/nav.js";
import { APP_NAME } from "./ui/constants.js";
import { escapeHtml } from "./ui/dom.js";

import * as todayView from "./ui/views/today.js";
import * as partnersView from "./ui/views/partners.js";
import * as partnerFormView from "./ui/views/partnerForm.js";
import * as captureView from "./ui/views/quickCapture.js";
import * as logView from "./ui/views/log.js";
import * as moreView from "./ui/views/more.js";
import * as onboardingView from "./ui/views/onboarding.js";

const store = new LocalStorageDataStore();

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
};

const routes = {
  today: todayView,
  partners: partnersView,
  capture: captureView,
  log: logView,
  more: moreView,
  onboarding: onboardingView,
};

let currentUnmount = null;

function parseHash() {
  const raw = (window.location.hash || "#/today").replace(/^#\/?/, "");
  const parts = raw.split("/").filter(Boolean);
  return { route: parts[0] || "today", params: parts.slice(1) };
}

async function dispatch() {
  const { route, params } = parseHash();
  const main = document.getElementById("app-main");
  const header = document.getElementById("app-header-wrap");
  const navWrap = document.getElementById("nav-wrap");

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
  navWrap.innerHTML = route === "onboarding" ? "" : renderNav(route === "partners" && params[0] ? "partners" : route);

  document.title = `${titleFor(route)} · ${APP_NAME}`;

  let mod;
  if (route === "partners" && params.length > 0) {
    mod = partnerFormView;
  } else {
    mod = routes[route] || todayView;
  }

  main.innerHTML = "";
  const unmount = await mod.mount(main, ctx, params);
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
    capture: "Quick capture",
    log: "Activity log",
    more: "More",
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

async function boot() {
  const boot = document.getElementById("boot-state");
  await store.init();

  if (store.hydrateNotice) {
    const notice = document.createElement("div");
    notice.className = "nudge-card";
    notice.setAttribute("role", "status");
    notice.innerHTML = `<p>${escapeHtml(store.hydrateNotice)}</p>`;
    document.body.insertBefore(notice, document.body.firstChild);
  }

  ctx.settings = await store.getSettings();

  boot.remove();
  document.getElementById("app-root").style.display = "";

  mountAnnouncer(document.getElementById("live-region"));
  updateBackupChip();

  window.addEventListener("hashchange", dispatch);
  await dispatch();

  store.subscribe((event) => {
    refreshSettingsAndChip();
    if (ctx.suppressAutoRefresh) return;
    // Cross-tab or bulk change (import/undo/wipe): re-render the current
    // screen from the store so it never shows stale data.
    dispatch();
  });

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
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Throughline: service worker registration failed.", err);
    });
  }
}

boot();
