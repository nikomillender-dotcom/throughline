// The app-level aria-live="polite" region (frontend-spec.md section 4 and 11.2).
// One shared region in the persistent header; every screen and flow announces
// through this single function instead of rolling its own live region.

let regionEl = null;

export function mountAnnouncer(el) {
  regionEl = el;
}

export function announce(message) {
  if (!regionEl) return;
  // Clear then set on the next tick so repeated identical messages still
  // re-announce (screen readers often ignore an unchanged live region).
  regionEl.textContent = "";
  window.setTimeout(() => {
    regionEl.textContent = message;
  }, 30);
}
