// Sign-up (frontend-spec-v3.md section 3.2), route #/signup, THREE beats:
// 1. username + password
// 2. the recovery-PIN vault (the flagship screen, section 3.2 beat 2)
// 3. land on Today (empty state)
//
// This view keeps ALL THREE beats under the SAME route on purpose: beat 2
// needs to render even though signUp() has already established a session
// (the app.js composition root special-cases #/signup so it never force-
// redirects away mid-vault-reveal; see the app.js comment at that gate).
// The PIN is held ONLY in this module's local closure for beat 2's lifetime
// and is never written to app state or storage past this screen.
import { COPY } from "../../copy.js";
import { escapeHtml, showFieldError } from "../../dom.js";
import { mountPinVault } from "../../components/pinVault.js";
import { SIGNUP_PREFILL_USERNAME_KEY } from "../../constants.js";

function errorMessageFor(code) {
  if (code === "username-taken") return COPY.authUsernameTaken;
  if (code === "weak-password") return COPY.authWeakPassword;
  return COPY.authUnknown;
}

export async function mount(main, ctx) {
  renderBeat1();

  function renderBeat1() {
    main.innerHTML = `
      <div class="auth-screen">
        <div class="auth-card">
          <div class="auth-wordmark">
            <svg width="26" height="26" viewBox="0 0 100 100" aria-hidden="true">
              <path d="M25,34 L75,34" stroke="#B67A00" stroke-width="10" stroke-linecap="round" fill="none"/>
              <path d="M25,66 L75,66" stroke="#6A4C93" stroke-width="10" stroke-linecap="round" fill="none"/>
              <path d="M50,28 L50,72" stroke="#C15F3C" stroke-width="10" stroke-linecap="round" fill="none"/>
              <path d="M25,50 L75,50" stroke="#1D6A8C" stroke-width="10" stroke-linecap="round" fill="none"/>
            </svg>
            Throughline
          </div>
          <h1 class="auth-heading">${escapeHtml(COPY.signUpHeading)}</h1>
          <form id="signup-form" novalidate>
            <div class="field">
              <label for="su-username">${escapeHtml(COPY.signInUsernameLabel)}</label>
              <input type="text" id="su-username" name="username" autocomplete="username" required minlength="3">
              <p class="field__help">${escapeHtml(COPY.authNoEmailHint)}</p>
            </div>
            <div class="field">
              <label for="su-password">${escapeHtml(COPY.signInPasswordLabel)}</label>
              <input type="password" id="su-password" name="new-password" autocomplete="new-password" required minlength="8">
              <p class="field__help">At least 8 characters.</p>
            </div>
            <p class="field__error" id="signup-error" role="alert" hidden></p>
            <button type="submit" class="btn btn--primary btn--block" id="signup-submit">${escapeHtml(COPY.signUpSubmit)}</button>
          </form>
          <p class="auth-quiet-link"><a href="#/signin">${escapeHtml(COPY.signUpBackToSignIn)}</a></p>
        </div>
      </div>
    `;

    const form = main.querySelector("#signup-form");
    const errorEl = main.querySelector("#signup-error");
    const submitBtn = main.querySelector("#signup-submit");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorEl.hidden = true;
      const usernameEl = main.querySelector("#su-username");
      const passwordEl = main.querySelector("#su-password");
      const username = usernameEl.value.trim();
      const password = passwordEl.value;

      // v3 trial-fix round, item 2 (root cause): this used to be a bare
      // `if (!username || !password) return;`, a SILENT no-op with zero
      // visible feedback, reproduced on a real mobile-viewport touch tap.
      // Every rejection path below is now specific AND visible (showFieldError
      // sets the text, un-hides it, scrolls it into view, and moves focus),
      // so a tap can never again look like it did nothing. These floors
      // (3 / 8 chars) match the HTML minlength attributes above, which are
      // otherwise inert because the form is intentionally novalidate (native
      // validation UI is inconsistent across mobile browsers; this is the
      // one validation path, checked here AND still enforced server-side).
      if (!username) return showFieldError(errorEl, COPY.authUsernameRequired, usernameEl);
      if (username.length < 3) return showFieldError(errorEl, COPY.authUsernameTooShort, usernameEl);
      if (!password) return showFieldError(errorEl, COPY.authPasswordRequired, passwordEl);
      if (password.length < 8) return showFieldError(errorEl, COPY.authWeakPassword, passwordEl);

      submitBtn.disabled = true;
      try {
        const result = await ctx.authStore.signUp(username, password);
        if (!result.ok) {
          showFieldError(errorEl, errorMessageFor(result.code), usernameEl);
          return;
        }
        renderBeat2(result.recoveryPin, username);
      } finally {
        submitBtn.disabled = false;
      }
    });

    main.querySelector("#su-username").focus();
  }

  function renderBeat2(recoveryPin, username) {
    main.innerHTML = `<div class="auth-screen"><div class="auth-card auth-card--vault" id="vault-wrap"></div></div>`;
    const wrap = main.querySelector("#vault-wrap");
    mountPinVault(wrap, {
      pin: recoveryPin,
      continueLabel: COPY.pinVaultContinueSignup,
      announce: ctx.announce,
      onContinue: async () => {
        // Beat 3, per Niko's UX ruling (v3 trial-fix round): the vault
        // save-gate stays exactly where it is (flagship, never weakened),
        // but account creation no longer drops the user straight into the
        // app. ctx.completeSignup (app.js) seeds the migration-detection
        // reference snapshot for this brand-new account FIRST, while the
        // session it needs is still live, THEN we sign out and land on
        // sign-in with a clear confirmation, so creating an account always
        // ends with one explicit, deliberate sign-in, matching how a
        // returning user gets in every other time.
        if (ctx.completeSignup) await ctx.completeSignup();
        await ctx.authStore.signOut();
        // Friction smoothing (Niko: "a bit difficult to create an account
        // and then sign in"): hand the just-chosen username to the sign-in
        // screen through sessionStorage so it can prefill it and jump
        // straight to the password field, the one thing left to actually
        // re-type. Best-effort: a private-browsing tab that blocks
        // sessionStorage should never take down account creation over a
        // pure convenience feature, so this is wrapped defensively.
        try { sessionStorage.setItem(SIGNUP_PREFILL_USERNAME_KEY, username); } catch { /* convenience only, never fatal */ }
        ctx.announce(COPY.signUpConfirmBanner);
        ctx.navigate("#/signin?created=1");
      },
    });
    main.querySelector("h2.vault__heading")?.setAttribute("tabindex", "-1");
    main.querySelector("h2.vault__heading")?.focus();
  }
}
