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
