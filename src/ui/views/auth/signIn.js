// Sign-in (frontend-spec-v3.md section 3.1), route #/signin. Signed-out,
// the composition root renders ONLY the auth screens (no nav, no chrome).
// Real <form>, real <label>s, autocomplete="username" / "current-password".
//
// This is also where the SECOND-DEVICE migration check happens
// (integration-overview-v3.md section 5, step 4): on a SUCCESSFUL sign-in
// (never on sign-up, which is always a clean/empty account, and never on a
// restored session at plain boot), diff this device's local data against
// the account's reference snapshot (src/store/migrationMock.js, the
// documented MOCK stand-in for the backend's real detection). A boot-time
// restored session skips this entirely on purpose: reconciliation is an
// explicit sign-in event, not something to re-litigate on every reload.
import { COPY } from "../../copy.js";
import { escapeHtml, showFieldError } from "../../dom.js";
import { detectMigrationCandidates, readReferenceSnapshot, saveReferenceSnapshot } from "../../../store/migrationMock.js";
import { SIGNUP_PREFILL_USERNAME_KEY } from "../../constants.js";

function errorMessageFor(code) {
  if (code === "invalid-credentials") return COPY.authInvalidCredentials;
  if (code === "rate-limited") return COPY.authRateLimited;
  return COPY.authUnknown;
}

export async function mount(main, ctx, params, { query } = {}) {
  // Niko's UX ruling, v3 trial-fix round: account creation lands here (not
  // straight into the app) with ?created=1, so the confirmation moment is
  // impossible to miss, both visually (this banner) and for screen readers
  // (ctx.announce, called by signUp.js right before this navigation, same
  // pattern resetSuccessToast already uses). Cleared via replaceState right
  // after render so a manual reload of this exact URL does not re-show it.
  const justCreated = query && query.created === "1";
  // M4 fix (Frederick's v3 replacement gate, must-fix round): ctx.
  // hasPreexistingLocalData is computed ONCE by the composition root
  // (app.js), never read from storage here (that would break the same
  // write-gate discipline every other screen already follows). When it is
  // true, this device holds real partner data waiting behind the sign-in
  // wall, and an upgrading user needs to hear that BEFORE they read a login
  // screen for an account they have never had.
  const showLocalDataReassurance = Boolean(ctx.hasPreexistingLocalData);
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
        ${justCreated ? `<p class="auth-confirm" role="status">${escapeHtml(COPY.signUpConfirmBanner)}</p>` : ""}
        ${showLocalDataReassurance ? `<p class="auth-confirm" role="status">${escapeHtml(COPY.signInLocalDataReassurance)}</p>` : ""}
        <h1 class="auth-heading">${escapeHtml(COPY.signInHeading)}</h1>
        <form id="signin-form" novalidate>
          <div class="field">
            <label for="si-username">${escapeHtml(COPY.signInUsernameLabel)}</label>
            <input type="text" id="si-username" name="username" autocomplete="username" required>
          </div>
          <div class="field">
            <label for="si-password">${escapeHtml(COPY.signInPasswordLabel)}</label>
            <input type="password" id="si-password" name="password" autocomplete="current-password" required>
          </div>
          <p class="field__error" id="signin-error" role="alert" hidden></p>
          <button type="submit" class="btn btn--primary btn--block" id="signin-submit">${escapeHtml(COPY.signInSubmit)}</button>
        </form>
        <p class="auth-quiet-link"><a href="#/reset">${escapeHtml(COPY.signInForgot)}</a></p>
        <p class="auth-quiet-link"><a href="#/signup">${escapeHtml(COPY.signInNewHere)}</a></p>
      </div>
    </div>
  `;

  if (justCreated) {
    // Replace, not push: a reload of this same URL should not keep
    // re-showing "account created" forever, and this must never add a
    // spurious back-button stop between sign-up and sign-in.
    history.replaceState(null, "", window.location.pathname + window.location.search + "#/signin");
  }

  // M4: the visible banner above is not enough on its own for a screen
  // reader user landing here fresh (a boot-time mount has nothing else to
  // draw attention to it); announce it through the app's one shared live
  // region, same mechanism signUpConfirmBanner already uses.
  if (showLocalDataReassurance) {
    ctx.announce(COPY.signInLocalDataReassurance);
  }

  const form = main.querySelector("#signin-form");
  const errorEl = main.querySelector("#signin-error");
  const submitBtn = main.querySelector("#signin-submit");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const usernameEl = main.querySelector("#si-username");
    const passwordEl = main.querySelector("#si-password");
    const username = usernameEl.value.trim();
    const password = passwordEl.value;

    // Same fix, same reason as signUp.js: a silent no-op here is the exact
    // same bug class, just one screen over. Never ship it twice.
    if (!username) return showFieldError(errorEl, COPY.authUsernameRequired, usernameEl);
    if (!password) return showFieldError(errorEl, COPY.authPasswordRequired, passwordEl);

    submitBtn.disabled = true;
    try {
      const result = await ctx.authStore.signIn(username, password);
      if (!result.ok) {
        showFieldError(errorEl, errorMessageFor(result.code), passwordEl);
        return;
      }
      await afterSuccessfulSignIn();
    } finally {
      submitBtn.disabled = false;
    }
  });

  async function afterSuccessfulSignIn() {
    // store.init() already ran at boot (app.js), local-only, so this
    // device's data is already readable the instant a session exists.
    const account = await ctx.authStore.getSession();
    if (!account) { ctx.navigate("#/today"); return; }

    // hasSeededData/markSeeded are ADDITIVE, mock-only helpers
    // (mockAuthStore.js), not part of the frozen AuthStore interface. The
    // real second-device tinder-migration wiring against SupabaseAuthStore
    // is NOT built this round (edelgard-v3-integration.md's seam-wiring
    // section names it as deferred, same honesty line as the local-first
    // outbox); an adapter that doesn't implement these helpers skips
    // straight to Today rather than crashing on a missing method.
    if (typeof ctx.authStore.hasSeededData !== "function") {
      ctx.navigate("#/today");
      return;
    }

    const alreadySeeded = await ctx.authStore.hasSeededData(account.username);
    if (!alreadySeeded) {
      // First-ever session for this account on this browser: a CLEAN
      // upload, no review needed (frontend-spec-v3.md section 4). Seed the
      // baseline and go straight in.
      await ctx.authStore.markSeeded(account.username);
      const [contacts, archived] = await Promise.all([
        ctx.store.listContacts({ status: "active" }),
        ctx.store.listContacts({ status: "archived" }),
      ]);
      saveReferenceSnapshot(account.username, [...contacts, ...archived]);
      ctx.navigate("#/today");
      return;
    }

    const [contacts, archived, activities] = await Promise.all([
      ctx.store.listContacts({ status: "active" }),
      ctx.store.listContacts({ status: "archived" }),
      ctx.store.listActivities(),
    ]);
    const allContacts = [...contacts, ...archived];
    const reference = readReferenceSnapshot(account.username);
    const merge = detectMigrationCandidates(allContacts, reference);

    if (!merge) {
      saveReferenceSnapshot(account.username, allContacts);
      ctx.navigate("#/today");
      return;
    }

    const countFor = (id) => activities.filter((a) => Array.isArray(a.contactIds) && a.contactIds.includes(id)).length;
    for (const d of merge.possibleDuplicates) {
      d.localCount = countFor(d.localId);
      d.referenceCount = countFor(d.referenceId);
    }
    ctx.pendingMigration = merge;
    ctx.navigate("#/migration-review");
  }

  // Friction smoothing (v3 phone-auth-fix, 2026-07-28; Niko's own words:
  // "a bit difficult to create an account and then sign in"): if signUp.js
  // just handed off the username it created (sessionStorage, read once and
  // immediately cleared so it can never prefill a LATER, unrelated visit to
  // this screen), prefill it here and send focus straight to the password
  // field instead, the one thing genuinely left to type. Any other arrival
  // at sign-in (a returning visit, a bookmark, an expired session) finds
  // nothing to read and falls back to the original behavior, focus on
  // username. Wrapped defensively: a private-browsing tab that blocks
  // sessionStorage should never break sign-in over a pure convenience.
  let prefillUsername = null;
  try {
    prefillUsername = sessionStorage.getItem(SIGNUP_PREFILL_USERNAME_KEY);
    if (prefillUsername) sessionStorage.removeItem(SIGNUP_PREFILL_USERNAME_KEY);
  } catch { /* convenience only, never fatal */ }
  if (prefillUsername) {
    main.querySelector("#si-username").value = prefillUsername;
    main.querySelector("#si-password").focus();
  } else {
    main.querySelector("#si-username").focus();
  }
}
