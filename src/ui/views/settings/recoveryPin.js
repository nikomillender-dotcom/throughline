// Settings > Recovery PIN (frontend-spec-v3.md section 3.4): view or
// regenerate the recovery PIN. regenerateRecoveryPin voids the old PIN and
// returns a fresh one, shown once via the SAME vault treatment as sign-up.
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";
import { mountPinVault } from "../../components/pinVault.js";
import { confirmDialog } from "../../components/confirmDialog.js";

export async function mount(main, ctx) {
  renderIntro();

  function renderIntro() {
    main.innerHTML = `
      ${backLinkHTML()}
      <h1>Recovery PIN</h1>
      <p class="meta">${escapeHtml(COPY.accountRecoveryPinIntro)}</p>
      <button type="button" class="btn btn--primary" id="regen-btn">${escapeHtml(COPY.accountRecoveryPinRegenerate)}</button>
      <p class="field__warning" style="margin-top: var(--sp-3)">${escapeHtml(COPY.accountRecoveryPinRegenerateWarning)}</p>
    `;
    main.querySelector("#regen-btn").addEventListener("click", async () => {
      const confirmed = await confirmDialog({
        title: COPY.accountRecoveryPinRegenerateWarning,
        confirmLabel: COPY.accountRecoveryPinRegenerate,
        cancelLabel: "Cancel",
      });
      if (!confirmed) return;
      try {
        const { recoveryPin } = await ctx.authStore.regenerateRecoveryPin();
        renderVault(recoveryPin);
      } catch (err) {
        ctx.announce(err.message || "Could not regenerate your PIN. Please try again.");
      }
    });
  }

  function renderVault(pin) {
    main.innerHTML = `${backLinkHTML()}<div id="vault-wrap"></div>`;
    mountPinVault(main.querySelector("#vault-wrap"), {
      pin,
      continueLabel: COPY.pinVaultContinueRegenerate,
      announce: ctx.announce,
      isRegenerate: true,
      onContinue: () => ctx.navigate("#/settings"),
    });
  }
}
