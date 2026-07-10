// Settings > Install (frontend-spec-v2.md section 8.1): the install-hint
// logic (standalone / beforeinstallprompt / iOS hint), moved from more.js
// UNCHANGED in behavior.
import { COPY } from "../../copy.js";
import { icons } from "../../components/icons.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";

export async function mount(main, ctx) {
  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Install</h1>
    <div id="install-hint"></div>
  `;

  const installWrap = main.querySelector("#install-hint");
  if (ctx.isStandalone()) {
    installWrap.innerHTML = `<p class="meta">Throughline is already installed on this device.</p>`;
  } else if (ctx.deferredInstallPrompt) {
    installWrap.innerHTML = `<button class="btn btn--tonal" id="install-btn">Add Throughline to your home screen</button>`;
    installWrap.querySelector("#install-btn").addEventListener("click", async () => {
      ctx.deferredInstallPrompt.prompt();
      await ctx.deferredInstallPrompt.userChoice;
      ctx.deferredInstallPrompt = null;
      installWrap.innerHTML = `<p class="meta">Thanks. Look for Throughline on your home screen.</p>`;
    });
  } else {
    installWrap.innerHTML = `<p class="meta">${icons.share()}${escapeHtml(COPY.pwaIOSInstallHint)}</p>`;
  }
}
