// Settings > Name (frontend-spec-v2.md section 8.2): replaces the "People"
// current-user picker. One free-text input, max 8 CODE POINTS (not UTF-16
// units, WATCH 9 in the pre-flag: a compound emoji can be several code
// points and get refused; that is acceptable, cosmetic behavior for a
// greeting field, not a bug we work around with grapheme segmentation).
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { isValidUserName } from "../../../store/validators.js";
import { backLinkHTML } from "./_shared.js";

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();

  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Name</h1>
    <div class="field">
      <label for="name-input">Your name</label>
      <input type="text" id="name-input" maxlength="40" aria-describedby="name-helper name-error" value="${escapeHtml(settings.userName)}">
      <p class="field__help" id="name-helper">${escapeHtml(COPY.nameHelper)}</p>
      <p class="field__error" id="name-error" role="alert" hidden></p>
    </div>
  `;

  const input = main.querySelector("#name-input");
  const errorEl = main.querySelector("#name-error");

  input.addEventListener("input", () => {
    // Live-truncate by CODE POINTS as the user types, never by UTF-16 length.
    const chars = [...input.value];
    if (chars.length > 8) {
      input.value = chars.slice(0, 8).join("");
    }
    errorEl.hidden = true;
  });

  input.addEventListener("change", async () => {
    const value = input.value;
    if (!isValidUserName(value)) {
      errorEl.hidden = false;
      errorEl.textContent = "Enter at least 1 character.";
      input.focus();
      return;
    }
    await ctx.withLocalMutation(() => ctx.store.saveSettings({ userName: value }));
    ctx.settings = await ctx.store.getSettings();
    ctx.announce("Name saved.");
  });
}
