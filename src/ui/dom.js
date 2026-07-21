// Small, dependency-free DOM helpers shared across views.

export function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function qs(root, sel) {
  return root.querySelector(sel);
}
export function qsa(root, sel) {
  return Array.from(root.querySelectorAll(sel));
}

/** Reduced-motion aware: returns true if the user prefers no motion. */
export function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// v3 (frontend-spec-v3.md section 5): the ONE desktop-breakpoint check every
// view/component reads, so the literal 960px value lives in exactly one
// place (matches --desktop-breakpoint in tokens.css). app.js also attaches
// a matchMedia change listener using this SAME query and re-dispatches the
// current route when it flips, so a live window resize across the
// breakpoint reflows correctly, not just a fresh boot at a given width.
const DESKTOP_MQ = "(min-width: 960px)";
export function isDesktopWidth() {
  return Boolean(window.matchMedia && window.matchMedia(DESKTOP_MQ).matches);
}
export function watchDesktopBreakpoint(onChange) {
  if (!window.matchMedia) return () => {};
  const mq = window.matchMedia(DESKTOP_MQ);
  const handler = () => onChange(mq.matches);
  if (mq.addEventListener) mq.addEventListener("change", handler);
  else mq.addListener(handler); // older Safari fallback
  return () => {
    if (mq.removeEventListener) mq.removeEventListener("change", handler);
    else mq.removeListener(handler);
  };
}

/**
 * Fade-and-collapse a list item out, then call onDone. Instant, no animation,
 * under prefers-reduced-motion (frontend-spec.md section 3.5).
 */
export function collapseAndRemove(el, onDone) {
  if (!el) return onDone && onDone();
  if (prefersReducedMotion()) {
    el.remove();
    onDone && onDone();
    return;
  }
  el.style.transition = "opacity 150ms ease, max-height 150ms ease, margin 150ms ease";
  el.style.overflow = "hidden";
  el.style.maxHeight = el.offsetHeight + "px";
  // Force reflow so the transition engages.
  // eslint-disable-next-line no-unused-expressions
  el.offsetHeight;
  requestAnimationFrame(() => {
    el.style.opacity = "0";
    el.style.maxHeight = "0";
    el.style.marginTop = "0";
    el.style.marginBottom = "0";
  });
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    el.remove();
    onDone && onDone();
  };
  el.addEventListener("transitionend", finish, { once: true });
  setTimeout(finish, 220); // safety net in case transitionend never fires
}

export function setText(el, text) {
  if (el) el.textContent = text;
}

/**
 * Shows a form-level error message and makes SURE it is actually visible,
 * not just present in the DOM (v3 trial-fix round, item 2: a mobile keyboard
 * can shrink the viewport enough that a newly-revealed message sits below
 * the fold with nothing to scroll it into view). Used by every auth screen
 * (sign in, sign up, reset) so "a tap that silently does nothing" can never
 * happen again in any of them: every rejected submit gets a visible,
 * scrolled-into-view, focused reason.
 * @param {HTMLElement} errorEl the (initially hidden) error paragraph
 * @param {string} message
 * @param {HTMLElement} [focusEl] field to return focus to, if any
 */
export function showFieldError(errorEl, message, focusEl) {
  errorEl.textContent = message;
  errorEl.hidden = false;
  errorEl.scrollIntoView({ block: "nearest" });
  if (focusEl) focusEl.focus();
}
