// Reset with PIN (frontend-spec-v3.md section 3.3), route #/reset. The
// recovery-PIN field accepts the code as ONE pasteable string (hyphens and
// spaces optional, normalized before send), allows password-manager
// autofill, and is NEVER built as segmented single-character boxes (WCAG
// 2.2 SC 3.3.8 Accessible Authentication).
import { COPY } from "../../copy.js";
import { escapeHtml, showFieldError } from "../../dom.js";

function errorMessageFor(code) {
  if (code === "invalid-pin") return COPY.resetInvalidPin;
  if (code === "rate-limited") return COPY.authRateLimited;
  if (code === "weak-password") return COPY.authWeakPassword;
  return COPY.authUnknown;
}

export async function mount(main, ctx) {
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
        <h1 class="auth-heading">${escapeHtml(COPY.resetHeading)}</h1>
        <form id="reset-form" novalidate>
          <div class="field">
            <label for="rs-username">${escapeHtml(COPY.resetUsernameLabel)}</label>
            <input type="text" id="rs-username" name="username" autocomplete="username" required>
          </div>
          <div class="field">
            <label for="rs-pin">${escapeHtml(COPY.resetPinLabel)}</label>
            <input type="text" id="rs-pin" name="one-time-code" autocomplete="one-time-code" inputmode="text" required
              placeholder="XXXX-XXXX-XXXXX">
            <p class="field__help">Paste it in one piece. Hyphens and spaces are optional.</p>
          </div>
          <div class="field">
            <label for="rs-new-password">${escapeHtml(COPY.resetNewPasswordLabel)}</label>
            <input type="password" id="rs-new-password" name="new-password" autocomplete="new-password" required minlength="8">
          </div>
          <p class="field__error" id="reset-error" role="alert" hidden></p>
          <button type="submit" class="btn btn--primary btn--block" id="reset-submit">${escapeHtml(COPY.resetSubmit)}</button>
          <p class="field__help auth-reassurance">${escapeHtml(COPY.resetReassurance)}</p>
        </form>
        <p class="auth-quiet-link"><a href="#/signin">${escapeHtml(COPY.resetBackToSignIn)}</a></p>
      </div>
    </div>
  `;

  const form = main.querySelector("#reset-form");
  const errorEl = main.querySelector("#reset-error");
  const submitBtn = main.querySelector("#reset-submit");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const usernameEl = main.querySelector("#rs-username");
    const pinEl = main.querySelector("#rs-pin");
    const passwordEl = main.querySelector("#rs-new-password");
    const username = usernameEl.value.trim();
    const pin = pinEl.value; // normalized inside authStore.resetPasswordWithPin
    const newPassword = passwordEl.value;

    // Same fix, same reason as signUp.js: a silent no-op here is the exact
    // same bug class, just one screen over. Never ship it twice.
    if (!username) return showFieldError(errorEl, COPY.authUsernameRequired, usernameEl);
    if (!pin) return showFieldError(errorEl, COPY.resetPinRequired, pinEl);
    if (!newPassword) return showFieldError(errorEl, COPY.authPasswordRequired, passwordEl);

    submitBtn.disabled = true;
    try {
      const result = await ctx.authStore.resetPasswordWithPin(username, pin, newPassword);
      if (!result.ok) {
        showFieldError(errorEl, errorMessageFor(result.code), pinEl);
        return;
      }
      ctx.announce(COPY.resetSuccessToast);
      ctx.navigate("#/signin");
    } finally {
      submitBtn.disabled = false;
    }
  });

  main.querySelector("#rs-username").focus();
}
