// The "new or replaces?" prompt (C2, frontend-spec-v2.1.md section 1.3). A
// real <dialog> (role="dialog" via the native element, aria-modal via
// showModal(), labelled, focus moves in on open, Escape = "It's a new
// promise" (the SAFE non-destructive default, since "replaces" mutates a
// second record), focus returns to the Save button's origin on close.
// Reduced motion: this dialog has no open/close transition at all, so it
// already appears instantly (nothing to gate behind prefers-reduced-motion).
//
// Same showModal()/close() focus-trap-and-return pattern as confirmDialog.js
// (v2), extended to a THREE-way choice (new / replaces / Escape-default-new)
// instead of yes/no.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";

const TRUNCATE_AT = 60;

/**
 * @param {{name: string, oldPromiseText: string}} opts
 * @returns {Promise<"new"|"replaces">}
 */
export function promisePromptDialog({ name, oldPromiseText }) {
  return new Promise((resolve) => {
    const lastFocused = document.activeElement;
    const truncated =
      oldPromiseText.length > TRUNCATE_AT
        ? `${oldPromiseText.slice(0, TRUNCATE_AT).trim()}...`
        : oldPromiseText;

    const dialog = document.createElement("dialog");
    dialog.className = "confirm-dialog promise-prompt-dialog";
    dialog.setAttribute("aria-labelledby", "promise-prompt-title");
    dialog.innerHTML = `
      <h2 id="promise-prompt-title">${escapeHtml(COPY.promisePromptTitle(name))}</h2>
      <p class="promise-prompt__old">"${escapeHtml(truncated)}"</p>
      <p>${escapeHtml(COPY.promisePromptQuestion)}</p>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="promise-prompt-new">${escapeHtml(COPY.promisePromptNew)}</button>
        <button type="button" class="btn btn--ghost" id="promise-prompt-replaces">${escapeHtml(COPY.promisePromptReplaces)}</button>
      </div>
    `;
    document.body.appendChild(dialog);

    dialog.querySelector("#promise-prompt-new").addEventListener("click", () => {
      dialog.returnValue = "new";
      dialog.close();
    });
    dialog.querySelector("#promise-prompt-replaces").addEventListener("click", () => {
      dialog.returnValue = "replaces";
      dialog.close();
    });

    // A native Escape-to-close leaves returnValue at its default (""), which
    // resolves to "new" below: Escape must NEVER trigger the branch that
    // mutates a second record.
    dialog.addEventListener("close", () => {
      const choice = dialog.returnValue === "replaces" ? "replaces" : "new";
      dialog.remove();
      lastFocused?.focus();
      resolve(choice);
    });

    dialog.showModal();
  });
}
