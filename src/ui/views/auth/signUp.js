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
import { escapeHtml } from "../../dom.js";
import { mountPinVault } from "../../components/pinVault.js";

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
      const username = main.querySelector("#su-username").value.trim();
      const password = main.querySelector("#su-password").value;
      if (!username || !password) return;

      submitBtn.disabled = true;
      try {
        const result = await ctx.authStore.signUp(username, password);
        if (!result.ok) {
          errorEl.textContent = errorMessageFor(result.code);
          errorEl.hidden = false;
          main.querySelector("#su-username").focus();
          return;
        }
        renderBeat2(result.recoveryPin);
      } finally {
        submitBtn.disabled = false;
      }
    });

    main.querySelector("#su-username").focus();
  }

  function renderBeat2(recoveryPin) {
    main.innerHTML = `<div class="auth-screen"><div class="auth-card auth-card--vault" id="vault-wrap"></div></div>`;
    const wrap = main.querySelector("#vault-wrap");
    mountPinVault(wrap, {
      pin: recoveryPin,
      continueLabel: COPY.pinVaultContinueSignup,
      announce: ctx.announce,
      onContinue: async () => {
        // Beat 3: land on Today. ctx.completeSignup (app.js) seeds the
        // migration-detection reference snapshot for this brand-new,
        // just-seeded account BEFORE navigating, so a later sign-in on
        // this same browser diffs against the right baseline.
        if (ctx.completeSignup) await ctx.completeSignup();
        ctx.navigate("#/today");
      },
    });
    main.querySelector("h2.vault__heading")?.setAttribute("tabindex", "-1");
    main.querySelector("h2.vault__heading")?.focus();
  }
}
