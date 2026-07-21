// The recovery-PIN vault card (frontend-spec-v3.md sections 3.2 beat 2 and
// 3.4): the flagship, GitHub-recovery-codes-serious moment. Shared between
// the sign-up flow (shown once) and Settings > Recovery PIN > regenerate
// (shown once again, same treatment). The PIN is NEVER cached in app state
// past the screen that shows it; this component takes the plaintext PIN as
// a prop and never persists it anywhere itself.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";
import { icons } from "./icons.js";

function downloadPinFile(pin) {
  const contents = `Throughline recovery PIN\n\n${pin}\n\nKeep this somewhere safe (a password manager is best). If you ever forget your password, this PIN lets you reset it yourself. Throughline never asks for your email, and if you ever lose this too, Niko can reset your account for you. Your data is never lost.\n`;
  const blob = new Blob([contents], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "throughline-recovery-pin.txt";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * @param {HTMLElement} root
 * @param {object} opts
 * @param {string} opts.pin the grouped display PIN, e.g. "R7QP-3F9M-X2WD5"
 * @param {string} opts.continueLabel
 * @param {() => void} opts.onContinue called only once the confirm box is checked
 * @param {(msg:string) => void} [opts.announce]
 * @param {boolean} [opts.isRegenerate] softer intro copy for the Settings regenerate case
 */
export function mountPinVault(root, { pin, continueLabel, onContinue, announce, isRegenerate = false }) {
  root.innerHTML = `
    <div class="vault">
      <p class="eyebrow">${escapeHtml(COPY.pinVaultEyebrow)}</p>
      <h2 class="vault__heading">${escapeHtml(COPY.pinVaultHeading)}</h2>
      <p class="vault__body">${escapeHtml(isRegenerate ? COPY.pinVaultRegenerateIntro : COPY.pinVaultBody)}</p>
      <p class="pindisp" id="pin-display" tabindex="0" aria-label="Your recovery PIN, ${escapeHtml(pin.replace(/-/g, ' '))}">${escapeHtml(pin)}</p>
      <div class="btn-row">
        <button type="button" class="btn btn--tonal" id="pin-copy-btn" style="flex:1">${icons.copy()}${escapeHtml(COPY.pinVaultCopy)}</button>
        <button type="button" class="btn btn--tonal" id="pin-download-btn" style="flex:1">${icons.download()}${escapeHtml(COPY.pinVaultDownload)}</button>
      </div>
      <div class="vault__caution">
        <p>${escapeHtml(COPY.pinVaultScreenshotCaution)}</p>
      </div>
      <div class="field vault__confirm">
        <label class="check-label" for="pin-confirm-checkbox">
          <input type="checkbox" id="pin-confirm-checkbox">
          ${escapeHtml(COPY.pinVaultCheckboxLabel)}
        </label>
        <p class="field__error" id="pin-confirm-hint" role="alert" hidden>${escapeHtml(COPY.pinVaultCheckboxHint)}</p>
      </div>
      <button type="button" class="btn btn--primary btn--block" id="pin-continue-btn">${escapeHtml(continueLabel)}</button>
    </div>
  `;

  const copyBtn = root.querySelector("#pin-copy-btn");
  const downloadBtn = root.querySelector("#pin-download-btn");
  const checkbox = root.querySelector("#pin-confirm-checkbox");
  const hint = root.querySelector("#pin-confirm-hint");
  const continueBtn = root.querySelector("#pin-continue-btn");

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pin);
      announce && announce(COPY.pinVaultCopied);
    } catch {
      announce && announce(COPY.pinVaultCopyFailed);
    }
  });
  downloadBtn.addEventListener("click", () => {
    downloadPinFile(pin);
    announce && announce(COPY.pinVaultDownloaded);
  });

  // N1: an ENABLED button with inline validation, never a silently-dead
  // disabled one. Clicking before the box is checked reveals a
  // programmatically-associated hint and moves focus to it.
  checkbox.addEventListener("change", () => {
    if (checkbox.checked) hint.hidden = true;
  });
  continueBtn.addEventListener("click", () => {
    if (!checkbox.checked) {
      hint.hidden = false;
      checkbox.setAttribute("aria-describedby", "pin-confirm-hint");
      checkbox.focus();
      return;
    }
    onContinue();
  });
}
