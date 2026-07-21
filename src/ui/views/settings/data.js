// Settings > Data (frontend-spec-v2.md section 8.1): "Clear all data" (the
// ERASE dialog), moved from more.js UNCHANGED in behavior.
import { backLinkHTML } from "./_shared.js";

export async function mount(main, ctx) {
  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Data & privacy</h1>
    <button class="btn btn--ghost" id="clear-all-btn">Clear all data</button>

    <dialog class="confirm-dialog" id="clear-dialog" aria-labelledby="clear-dialog-title" aria-describedby="clear-dialog-desc">
      <h2 id="clear-dialog-title">Clear all data</h2>
      <p id="clear-dialog-desc">This permanently erases every partner, activity, and setting on this device. This cannot be undone from within the app. Export a backup first if you are not sure.</p>
      <div class="field">
        <label for="erase-confirm-input">Type ERASE to confirm</label>
        <input type="text" id="erase-confirm-input" autocomplete="off">
      </div>
      <div class="btn-row">
        <button class="btn btn--ghost" id="erase-confirm-btn" disabled>Erase everything</button>
        <button class="btn btn--link" id="erase-cancel-btn">Cancel</button>
      </div>
    </dialog>
  `;

  const dialog = main.querySelector("#clear-dialog");
  const eraseInput = main.querySelector("#erase-confirm-input");
  const eraseBtn = main.querySelector("#erase-confirm-btn");
  let lastFocused = null;

  main.querySelector("#clear-all-btn").addEventListener("click", () => {
    lastFocused = document.activeElement;
    dialog.showModal();
    eraseInput.value = "";
    eraseBtn.disabled = true;
    eraseInput.focus();
  });
  eraseInput.addEventListener("input", () => {
    eraseBtn.disabled = eraseInput.value.trim() !== "ERASE";
  });
  main.querySelector("#erase-cancel-btn").addEventListener("click", () => {
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    lastFocused?.focus();
  });
  eraseBtn.addEventListener("click", async () => {
    await ctx.store.wipeAll();
    dialog.close();
    ctx.announce("All data cleared.");
    window.location.hash = "#/today";
  });
}
