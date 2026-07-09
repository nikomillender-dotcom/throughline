import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, ASSIGNEE_LABELS, DROP_REASONS } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr, formatDisplayDate } from "../../store/dateUtil.js";
import { startingPointDays, suggestedNextDate, rhythmPhrase } from "../../store/cadence.js";
import { deriveNextActionText } from "../../store/actionText.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { emptyContactDraft } from "../../store/validators.js";
import { ValidationError } from "../../store/localStorageDataStore.js";

export async function mount(main, ctx, params) {
  const raw = params[0] || "new";
  const [idOrNew, query] = raw.split("?");
  const isRestoreFlow = query === "restore=1";
  const isNew = idOrNew === "new";

  const settings = await ctx.store.getSettings();
  const allContacts = await ctx.store.listContacts({ status: "active" });
  const archivedContacts = await ctx.store.listContacts({ status: "archived" });
  const orgOptions = [...new Set([...allContacts, ...archivedContacts].map((c) => c.org))];

  let contact = isNew
    ? emptyContactDraft({ assignee: settings.currentUser })
    : await ctx.store.getContact(idOrNew);

  if (!contact) {
    main.innerHTML = `<h1>Partner not found</h1><p><a href="#/partners">Back to Partners</a></p>`;
    return;
  }

  const overrideDays = contact.cadenceOverrideDays;
  let showOverrideInput = overrideDays != null;

  main.innerHTML = `
    <h1>${isNew ? "Add a partner" : escapeHtml(contact.org) || "Edit partner"}</h1>
    ${isRestoreFlow ? `<div class="nudge-card"><p>Restoring "${escapeHtml(contact.org)}" needs a next follow-up date before it can go active again.</p></div>` : ""}
    <form id="partner-form" novalidate>
      <div class="field">
        <label for="f-org">Organization</label>
        <input type="text" id="f-org" list="org-options" maxlength="120" required value="${escapeHtml(contact.org)}">
        <datalist id="org-options">
          ${orgOptions.map((o) => `<option value="${escapeHtml(o)}">`).join("")}
        </datalist>
      </div>
      <div class="field">
        <label for="f-contact-name">Contact name</label>
        <input type="text" id="f-contact-name" maxlength="80" value="${escapeHtml(contact.contactName)}">
      </div>
      <div class="field">
        <label for="f-email">Email</label>
        <input type="email" id="f-email" value="${escapeHtml(contact.email)}">
      </div>
      <div class="field">
        <label for="f-phone">Phone</label>
        <input type="tel" id="f-phone" value="${escapeHtml(contact.phone)}">
      </div>
      <fieldset class="field">
        <legend>Prong</legend>
        <div class="segmented">
          ${["community", "school", "employer"].map((p) => `
            <label>
              <input type="radio" name="f-prong" value="${p}" ${contact.prong === p ? "checked" : ""} required>
              ${escapeHtml(PRONG_META[p].label)}
            </label>`).join("")}
        </div>
      </fieldset>
      <div class="field">
        <label for="f-stage">Stage</label>
        <select id="f-stage">
          ${Object.keys(STAGE_LABELS).map((s) => `<option value="${s}" ${contact.stage === s ? "selected" : ""}>${STAGE_LABELS[s]}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="f-last-contact">Last conversation</label>
        <input type="date" id="f-last-contact" value="${contact.lastContactDate || ""}">
      </div>
      <div class="field">
        <label for="f-promise">What you promised or offered</label>
        <textarea id="f-promise" maxlength="300">${escapeHtml(contact.promise)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="promise-warning" hidden></p>
      </div>
      <div class="field">
        <label for="f-promise-date">Promise due date (optional)</label>
        <input type="date" id="f-promise-date" value="${contact.promiseDueDate || ""}">
        <p class="field__help">If you set this, it becomes the follow-up date.</p>
      </div>
      <div class="field">
        <label for="f-next-date">Next follow-up date</label>
        <input type="date" id="f-next-date" value="${contact.nextFollowUpDate || ""}" aria-describedby="next-date-error" required>
        <p class="field__error" id="next-date-error" role="alert" hidden></p>
        <button type="button" class="btn btn--link" id="use-suggested" hidden></button>
      </div>
      <div class="field">
        <label for="f-cadence-override">Follow-up rhythm</label>
        <p class="field__help" id="rhythm-phrase"></p>
        <button type="button" class="btn btn--link" id="rhythm-edit" ${showOverrideInput ? "hidden" : ""}>Change this rhythm</button>
        <input type="number" id="f-cadence-override" min="1" max="365" value="${overrideDays ?? ""}" ${showOverrideInput ? "" : "hidden"} style="max-width:120px; margin-top:var(--sp-2)">
      </div>
      <div class="field">
        <label for="f-assignee">Assignee</label>
        <select id="f-assignee">
          ${Object.keys(ASSIGNEE_LABELS).map((a) => `<option value="${a}" ${contact.assignee === a ? "selected" : ""}>${ASSIGNEE_LABELS[a]}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="f-notes">Notes</label>
        <textarea id="f-notes" maxlength="1000">${escapeHtml(contact.notes)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="notes-warning" hidden></p>
      </div>

      <div class="btn-row">
        <button type="submit" class="btn btn--primary">${escapeHtml(COPY.save)}</button>
        <a class="btn btn--link" href="#/partners">Cancel</a>
      </div>
      ${!isNew && contact.status === "active" ? `
        <div class="btn-row" style="margin-top: var(--sp-4)">
          <button type="button" class="btn btn--ghost" id="archive-btn">Drop this partner</button>
        </div>` : ""}
    </form>
  `;

  const form = main.querySelector("#partner-form");
  const stageSelect = main.querySelector("#f-stage");
  const overrideInput = main.querySelector("#f-cadence-override");
  const rhythmPhraseEl = main.querySelector("#rhythm-phrase");

  function refreshRhythmPhrase() {
    const days = overrideInput.hidden || overrideInput.value === ""
      ? (settings.cadenceDefaults[stageSelect.value] ?? settings.cadenceDefaults.new)
      : Number(overrideInput.value);
    rhythmPhraseEl.textContent = COPY.rhythmControl(contact.org || "this partner", rhythmPhrase(days));
  }
  refreshRhythmPhrase();
  stageSelect.addEventListener("change", refreshRhythmPhrase);
  overrideInput.addEventListener("input", refreshRhythmPhrase);
  main.querySelector("#rhythm-edit").addEventListener("click", () => {
    overrideInput.hidden = false;
    main.querySelector("#rhythm-edit").hidden = true;
    overrideInput.focus();
    refreshRhythmPhrase();
  });

  function wirePIIWarning(fieldId, warningId) {
    const field = main.querySelector(`#${fieldId}`);
    const warning = main.querySelector(`#${warningId}`);
    field.addEventListener("blur", () => {
      const flagged = looksLikeStudentPII(field.value);
      warning.hidden = !flagged;
      warning.textContent = flagged ? COPY.piiSoftWarning : "";
    });
  }
  wirePIIWarning("f-promise", "promise-warning");
  wirePIIWarning("f-notes", "notes-warning");

  const nextDateInput = main.querySelector("#f-next-date");
  const nextDateError = main.querySelector("#next-date-error");
  const useSuggestedBtn = main.querySelector("#use-suggested");

  useSuggestedBtn.addEventListener("click", () => {
    const draft = readForm();
    const suggested = suggestedNextDate(draft, settings.cadenceDefaults);
    nextDateInput.value = suggested;
    nextDateError.hidden = true;
    nextDateInput.removeAttribute("aria-invalid");
    useSuggestedBtn.hidden = true;
  });

  function readForm() {
    const prongEl = main.querySelector('input[name="f-prong"]:checked');
    return {
      ...contact,
      org: main.querySelector("#f-org").value.trim(),
      contactName: main.querySelector("#f-contact-name").value.trim(),
      email: main.querySelector("#f-email").value.trim(),
      phone: main.querySelector("#f-phone").value.trim(),
      prong: prongEl ? prongEl.value : contact.prong,
      stage: stageSelect.value,
      lastContactDate: main.querySelector("#f-last-contact").value || null,
      promise: main.querySelector("#f-promise").value.trim(),
      promiseDueDate: main.querySelector("#f-promise-date").value || null,
      nextFollowUpDate: nextDateInput.value || "",
      assignee: main.querySelector("#f-assignee").value,
      notes: main.querySelector("#f-notes").value.trim(),
      cadenceOverrideDays: overrideInput.hidden || overrideInput.value === "" ? null : Number(overrideInput.value),
    };
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const draft = readForm();

    // INV-1, enforced here in the UI as fast feedback (the adapter also enforces it).
    if (draft.status !== "archived" && !draft.nextFollowUpDate) {
      nextDateError.hidden = false;
      nextDateError.textContent = COPY.requiredDateError;
      nextDateInput.setAttribute("aria-invalid", "true");
      const suggested = suggestedNextDate(draft, settings.cadenceDefaults);
      useSuggestedBtn.hidden = false;
      useSuggestedBtn.textContent = COPY.useSuggestedDate(formatDisplayDate(suggested));
      nextDateInput.focus();
      return;
    }
    if (!draft.org) {
      main.querySelector("#f-org").focus();
      return;
    }

    draft.nextActionText = deriveNextActionText(draft);

    try {
      if (isRestoreFlow) {
        await ctx.withLocalMutation(() => ctx.store.restoreContact(contact.id, draft.nextFollowUpDate));
        // Restore clears archived fields and sets the date on the store side;
        // mirror that here before pushing any other edits from this same form.
        draft.status = "active";
        draft.archivedReason = "";
        draft.archivedAt = null;
        await ctx.withLocalMutation(() => ctx.store.saveContact(draft));
      } else {
        await ctx.withLocalMutation(() => ctx.store.saveContact(draft));
      }
      ctx.announce(isNew ? `Saved. ${draft.org} added.` : `Saved changes to ${draft.org}.`);
      ctx.navigate("#/partners");
    } catch (err) {
      if (err instanceof ValidationError) {
        nextDateError.hidden = false;
        nextDateError.textContent = err.problems.join(" ");
        nextDateInput.focus();
      } else {
        nextDateError.hidden = false;
        nextDateError.textContent = "Could not save. Please try again.";
      }
    }
  });

  const archiveBtn = main.querySelector("#archive-btn");
  if (archiveBtn) {
    archiveBtn.addEventListener("click", () => showArchivePanel());
  }

  function showArchivePanel() {
    const panelId = "archive-panel";
    if (main.querySelector(`#${panelId}`)) return;
    const panel = document.createElement("div");
    panel.id = panelId;
    panel.className = "card";
    panel.innerHTML = `
      <fieldset class="field">
        <legend>Why are you dropping this partner?</legend>
        ${DROP_REASONS.map((r) => `
          <label style="display:block; font-weight:400; margin-bottom:4px;">
            <input type="radio" name="archive-reason" value="${escapeHtml(r)}"> ${escapeHtml(r)}
          </label>`).join("")}
        <label style="display:block; font-weight:400;">
          <input type="radio" name="archive-reason" value="Other"> Other
        </label>
      </fieldset>
      <div class="btn-row">
        <button type="button" class="btn btn--ghost" id="confirm-archive">Confirm drop</button>
        <button type="button" class="btn btn--link" id="cancel-archive">Cancel</button>
      </div>
    `;
    form.appendChild(panel);
    panel.querySelector("#cancel-archive").addEventListener("click", () => panel.remove());
    panel.querySelector("#confirm-archive").addEventListener("click", async () => {
      const checked = panel.querySelector('input[name="archive-reason"]:checked');
      if (!checked) return;
      await ctx.withLocalMutation(() => ctx.store.archiveContact(contact.id, checked.value));
      ctx.announce(COPY.droppedToast);
      ctx.navigate("#/partners");
    });
    panel.querySelector('input[type="radio"]').focus();
  }
}
