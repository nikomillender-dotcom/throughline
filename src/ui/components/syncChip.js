// The sync chip (frontend-spec-v3.md section 7 + N5): one chip in the
// header slot the v2.1 backup chip used to occupy, four honest local-first
// states. Reads getSyncStatus()/subscribeSync() off the DataStore, never
// derives its own truth.
//
// N5: never color-alone (every state carries a word); a POLITE aria-live
// region announces only MEANINGFUL transitions (going offline, an error,
// back-online-all-caught-up), not every routine "Syncing..."; the spinner
// respects prefers-reduced-motion (swaps to static text).
import { COPY } from "../copy.js";
import { escapeHtml, prefersReducedMotion } from "../dom.js";

function relativeSyncedLabel(iso) {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 90 * 1000) return COPY.syncedJustNow;
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

let unsubscribe = null;
let rootEl = null;
let lastMeaningfulState = null; // tracks the previous state so we only announce real transitions
let lastStatus = null;

function stateHTML(status) {
  const { connection, state, pendingCount, dataAsOf } = status;
  const reduced = prefersReducedMotion();

  if (connection === "offline" && pendingCount > 0) {
    return {
      cls: "chip--sync-offline",
      html: `<span class="sync-dot sync-dot--queued" aria-hidden="true"></span>${escapeHtml(COPY.syncOfflinePending(pendingCount))}`,
    };
  }
  if (connection === "offline") {
    // SELF-CAUGHT GAP (logged to the build report): the spec's four named
    // states are synced / syncing / "offline, N changes waiting" / stale
    // "As of {when}", but never explicitly names "offline, nothing queued
    // yet, data still fresh" (the moment right after going offline with no
    // pending writes). The literal "As of {when}" copy alone in that
    // window drops the word "offline" entirely, which fails the "honest at
    // a glance" bar (SC 1.4.1: color is not the only carrier, but a
    // MISSING word is just as silent). Always leading with "Offline" here,
    // regardless of staleness, closes the gap without inventing a fifth
    // visual state or a new dot color.
    const asOf = dataAsOf ? relativeSyncedLabel(dataAsOf) : null;
    // Composed lowercase (not COPY.syncAsOf's standalone capitalized form,
    // which would read "Offline, As of just now." mid-sentence).
    return {
      cls: "chip--sync-offline",
      html: `<span class="sync-dot sync-dot--offline" aria-hidden="true"></span>${asOf ? `Offline, as of ${escapeHtml(asOf)}.` : "Offline."}`,
    };
  }
  if (state === "syncing") {
    return {
      cls: "chip--sync-syncing",
      html: reduced
        ? `<span class="sync-dot sync-dot--queued" aria-hidden="true"></span>${escapeHtml(COPY.syncingLabel)}`
        : `<span class="sync-spinner" aria-hidden="true"></span>${escapeHtml(COPY.syncingLabel)}`,
    };
  }
  // synced (the common case)
  return {
    cls: "chip--sync-synced",
    html: `<span class="sync-dot sync-dot--synced" aria-hidden="true"></span>${escapeHtml(COPY.syncedLabel)} <span class="meta">${escapeHtml(relativeSyncedLabel(status.lastSyncedAt))}</span>`,
  };
}

/**
 * v3 (section 5.1): the desktop rail's account chip carries "username + the
 * live sync dot" too. Rather than a second independent subscription (which
 * would double-fire the aria-live announcement below), this same render()
 * pass ALSO paints a small dot into #rail-sync-dot if one currently exists
 * in the DOM (nav.js re-renders the rail on every navigation; the dot
 * itself is queried fresh each call, never cached, so it self-heals after
 * any re-render without a second subscribe/unsubscribe cycle).
 */
function paintRailDot(status) {
  const dot = document.getElementById("rail-sync-dot");
  if (!dot) return;
  const cls = status.connection === "offline" ? "sync-dot--offline" : status.state === "syncing" ? "sync-dot--queued" : "sync-dot--synced";
  dot.className = `sync-dot ${cls}`;
  const label = document.getElementById("rail-sync-label");
  if (label) {
    label.textContent = status.connection === "offline"
      ? (status.pendingCount > 0 ? `Offline, ${status.pendingCount} waiting` : "Offline")
      : status.state === "syncing" ? COPY.syncingLabel : COPY.syncedLabel;
  }
}

/** Re-paints the rail's sync dot from the last known status, WITHOUT
 *  re-announcing anything. Call this after any nav.js re-render (a fresh
 *  #rail-sync-dot element exists post-innerHTML-replace and needs painting
 *  immediately, not just on the next live status change). */
export function refreshSyncChipDisplay() {
  if (lastStatus) paintRailDot(lastStatus);
}

function render(status) {
  lastStatus = status;
  paintRailDot(status);
  if (!rootEl) return;
  const { cls, html } = stateHTML(status);
  rootEl.innerHTML = `<span class="chip sync-chip ${cls}">${html}</span>`;

  // N5: announce only meaningful transitions, via the app's shared live
  // region (never a second competing live region), and never on the very
  // first render (that would announce on every single page load).
  const meaningful = status.connection === "offline" || status.state === "error"
    ? "offline"
    : (lastMeaningfulState === "offline" && status.connection === "online" ? "back-online" : null);
  if (meaningful && lastMeaningfulState !== null) {
    const liveRegion = document.getElementById("live-region");
    if (liveRegion) {
      // Self-caught (same gap as the chip text fix above): announcing
      // "0 changes waiting" when nothing is actually queued reads like a
      // stuck/broken sync, not the "holding your work" reassurance the
      // spec asks for. Only use the "N changes waiting" phrasing once
      // there truly IS something queued.
      const msg = meaningful === "back-online"
        ? COPY.syncBackOnline
        : (status.pendingCount > 0 ? COPY.syncOfflinePending(status.pendingCount) : COPY.syncOfflineNothingPending);
      liveRegion.textContent = "";
      window.setTimeout(() => { liveRegion.textContent = msg; }, 30);
    }
  }
  lastMeaningfulState = status.connection === "offline" ? "offline" : "online";
}

/** Mounts (or re-mounts) the sync chip into `root`, subscribing to the
 *  store's sync status for the lifetime of the app (survives route changes;
 *  call this once at boot, same pattern as mountAddMenu/mountAnnouncer). */
export async function mountSyncChip(root, store) {
  rootEl = root;
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  const initial = await store.getSyncStatus();
  lastMeaningfulState = initial.connection === "offline" ? "offline" : "online";
  render(initial);
  unsubscribe = store.subscribeSync((status) => render(status));
}
