// The one shared delete-confirm dialog (frontend-spec-v2.md section 9.1): a
// real <dialog>, focus-trapped and returned on close by the browser's own
// showModal()/close() behavior (the same pattern v1's "Clear all data"
// dialog already used). [Delete] / [Cancel], never a third option.
import { escapeHtml } from "../dom.js";

/**
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} [opts.confirmLabel] default "Delete"
 * @param {string} [opts.cancelLabel] default "Cancel"
 * @returns {Promise<boolean>} true if the user confirmed
 */
export function confirmDialog({ title, confirmLabel = "Delete", cancelLabel = "Cancel" }) {
  return new Promise((resolve) => {
    const lastFocused = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "confirm-dialog";
    dialog.setAttribute("aria-labelledby", "confirm-dialog-title");
    dialog.innerHTML = `
      <h2 id="confirm-dialog-title">${escapeHtml(title)}</h2>
      <div class="btn-row">
        <button type="button" class="btn btn--ghost" id="confirm-dialog-yes">${escapeHtml(confirmLabel)}</button>
        <button type="button" class="btn btn--link" id="confirm-dialog-no">${escapeHtml(cancelLabel)}</button>
      </div>
    `;
    document.body.appendChild(dialog);

    dialog.querySelector("#confirm-dialog-yes").addEventListener("click", () => {
      dialog.returnValue = "yes";
      dialog.close();
    });
    dialog.querySelector("#confirm-dialog-no").addEventListener("click", () => {
      dialog.returnValue = "no";
      dialog.close();
    });

    // A native Escape-to-close also lands here with returnValue unset ("no").
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "yes";
      dialog.remove();
      lastFocused?.focus();
      resolve(confirmed);
    });

    dialog.showModal();
  });
}
