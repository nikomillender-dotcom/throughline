// v3 phone-auth-fix (2026-07-28): the ROOT CAUSE fix for the "Create Account
// button literally doesn't work" / dead Sign In button reports.
//
// WHAT WAS ACTUALLY HAPPENING: on a real phone, opening the on-screen
// keyboard does NOT shrink the page's normal CSS viewport (vh, dvh, or
// window.innerHeight) by default; it only shrinks a separate, older number
// called the "visual viewport" (window.visualViewport.height), confirmed
// against Chrome's own documentation of viewport resize behavior. The auth
// screens (sign in / sign up / reset, all sharing .auth-screen in
// components.css) size themselves with `min-height: 100dvh` and center
// their card with flexbox. Since dvh never shrank, that box stayed pinned
// to the FULL, un-shrunk screen height the whole time the keyboard was up,
// so the card kept centering against a height that no longer matched what
// was actually visible. On a 390x844 phone with a real keyboard eating the
// bottom 336 to 420px (a password field's autofill/"suggest a strong
// password" bar makes it the larger number), the Create Account / Sign In
// button landed BELOW the visible area, with zero scrollable room to reach
// it (proven live: .app-shell's scrollHeight only exceeded its clientHeight
// by 36px, nowhere near enough to bridge a 300+px gap). A real thumb tap
// where the button SHOULD be lands on nothing, or on the keyboard itself:
// exactly "the button literally doesn't work."
//
// THE FIX: window.visualViewport IS the one number that reliably tracks the
// keyboard, in every major mobile browser (Safari included, unlike the
// interactive-widget meta tag in index.html, which today mostly only helps
// Chromium phones). This module mirrors that number into a CSS custom
// property, --app-vvh, in real pixels, on load and on every resize.
// components.css uses `var(--app-vvh, 100dvh)` for .auth-screen's
// min-height instead of a bare 100dvh, so the card always centers against
// the space a phone is actually showing right now, keyboard open or not.
// Scoped ONLY to auth screens on purpose (the emergency this fixes), not
// applied app-wide, so nothing about Today/Partners/Settings changes.
export function initKeyboardAwareViewport() {
  const vv = window.visualViewport;
  if (!vv) return; // no visualViewport support: CSS's own `, 100dvh` fallback keeps pre-fix behavior, never worse
  const root = document.documentElement;
  const apply = () => root.style.setProperty("--app-vvh", `${vv.height}px`);
  apply();
  vv.addEventListener("resize", apply);
}
