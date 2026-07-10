// The consolidated partner form (frontend-spec-v2.md section 6). Quick
// Capture is retired; its "add fast, keep momentum" loop (save-and-add-
// another + event-tag/prong carry-forward) now lives here, reached at
// #/partners/new (add) and #/partners/:id/edit (edit).
import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, DROP_REASONS } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr, formatDisplayDate } from "../../store/dateUtil.js";
import { startingPointDays, suggestedNextDate, rhythmPhrase } from "../../store/cadence.js";
import { deriveNextActionText } from "../../store/actionText.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { emptyContactDraft } from "../../store/validators.js";
import { ValidationError } from "../../store/validators.js";

// Carry-forward across "Save and add another" (the old quick-capture loop,
// SC 3.3.7): module-scoped so it survives this view remounting itself.
let carryForwardTag = "";
let carryForwardProng = "community";

export async function mount(main, ctx, params, opts = {}) {
  const idOrNew = params[0] || "new";
  const isRestoreFlow = opts.query?.restore === "1";
  const isNew = idOrNew === "new";

  const settings = await ctx.store.getSettings();
  const allContacts = await ctx.store.listContacts({ status: "active" });
  const archivedContacts = await ctx.store.listContacts({ status: "archived" });
  const orgOptions = [...new Set([...allContacts, ...archivedContacts].map((c) => c.org))];

  let contact = isNew
    ? emptyContactDraft({ eventTag: carryForwardTag, prong: carryForwardProng })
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
        <label for="f-job-title">Job title</label>
        <input type="text" id="f-job-title" maxlength="80" value="${escapeHtml(contact.jobTitle)}">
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
        <div class="segmented segmented--small">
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

      <fieldset class="field event-fieldset">
        <legend>Where you met (optional)</legend>
        <div class="field">
          <label for="f-event-tag">Event</label>
          <input type="text" id="f-event-tag" maxlength="80" placeholder="e.g. State Fair 2026" value="${escapeHtml(contact.eventTag)}">
        </div>
        <div class="field">
          <label for="f-event-talked">What you talked about</label>
          <input type="text" id="f-event-talked" maxlength="200">
          <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
          <p class="field__warning" id="talked-warning" hidden></p>
        </div>
        <div class="field">
          <label for="f-promise">What you promised</label>
          <input type="text" id="f-promise" maxlength="300" value="${escapeHtml(contact.promise)}">
          <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
          <p class="field__warning" id="promise-warning" hidden></p>
        </div>
      </fieldset>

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
        <label for="f-notes">Notes</label>
        <textarea id="f-notes" maxlength="1000">${escapeHtml(contact.notes)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="notes-warning" hidden></p>
      </div>

      ${isNew ? `
      <div class="qc-preview" id="qc-preview"></div>` : ""}

      <div class="btn-row">
        ${isNew ? `<button type="submit" class="btn btn--primary" id="save-and-add-another">${escapeHtml(COPY.saveAndAddAnother)}</button>` : ""}
        <button type="submit" class="btn ${isNew ? "btn--tonal" : "btn--primary"}" id="save-btn">${escapeHtml(COPY.save)}</button>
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
  // Frederick finding 8: every freehand path gets the PII soft-warning, no
  // gaps, including the new event-section fields.
  wirePIIWarning("f-promise", "promise-warning");
  wirePIIWarning("f-event-talked", "talked-warning");
  wirePIIWarning("f-notes", "notes-warning");

  const nextDateInput = main.querySelector("#f-next-date");
  const nextDateError = main.querySelector("#next-date-error");
  const useSuggestedBtn = main.querySelector("#use-suggested");

  // v2 (section 6, "Suggested first date"): a brand-new partner previews the
  // default next-follow-up date, exactly like quick-capture did.
  const previewEl = main.querySelector("#qc-preview");
  if (isNew) {
    const refreshPreview = () => {
      const dateVal = nextDateInput.value || suggestedNextDate(contact, settings.cadenceDefaults);
      const days = startingPointDays(contact, settings.cadenceDefaults);
      previewEl.textContent = COPY.quickCaptureNextDatePreview(formatDisplayDate(dateVal, { withWeekday: true }), `in ${days} days`);
    };
    if (!nextDateInput.value) {
      nextDateInput.value = suggestedNextDate(contact, settings.cadenceDefaults);
    }
    refreshPreview();
    nextDateInput.addEventListener("change", refreshPreview);
  }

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
      jobTitle: main.querySelector("#f-job-title").value.trim(),
      email: main.querySelector("#f-email").value.trim(),
      phone: main.querySelector("#f-phone").value.trim(),
      prong: prongEl ? prongEl.value : contact.prong,
      stage: stageSelect.value,
      eventTag: main.querySelector("#f-event-tag").value.trim(),
      lastContactDate: main.querySelector("#f-last-contact").value || null,
      promise: main.querySelector("#f-promise").value.trim(),
      promiseDueDate: main.querySelector("#f-promise-date").value || null,
      nextFollowUpDate: nextDateInput.value || "",
      assignee: "niko", // v2: dormant, always stamped, never shown
      notes: main.querySelector("#f-notes").value.trim(),
      cadenceOverrideDays: overrideInput.hidden || overrideInput.value === "" ? null : Number(overrideInput.value),
    };
  }

  let addAnother = false;
  const saveAndAddBtn = main.querySelector("#save-and-add-another");
  if (saveAndAddBtn) saveAndAddBtn.addEventListener("click", () => { addAnother = true; });
  main.querySelector("#save-btn").addEventListener("click", () => { addAnother = false; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const draft = readForm();
    const talked = main.querySelector("#f-event-talked").value.trim();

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
      let saved;
      if (isRestoreFlow) {
        await ctx.withLocalMutation(() => ctx.store.restoreContact(contact.id, draft.nextFollowUpDate));
        // Restore clears archived fields and sets the date on the store side;
        // mirror that here before pushing any other edits from this same form.
        draft.status = "active";
        draft.archivedReason = "";
        draft.archivedAt = null;
        saved = await ctx.withLocalMutation(() => ctx.store.saveContact(draft));
      } else {
        saved = await ctx.withLocalMutation(() => ctx.store.saveContact(draft));
      }

      // v2 section 6: if ANY event-section field was touched on a NEW
      // partner, also create a "Met" activity. Never re-created on edit.
      const eventTouched = isNew && (draft.eventTag || talked || draft.promise);
      if (eventTouched) {
        await ctx.withLocalMutation(() => ctx.store.saveActivity({
          contactIds: [saved.id],
          date: todayStr(),
          title: talked ? `Met ${saved.org}: ${talked}` : `Met ${saved.org}`,
          prong: saved.prong,
          eventTag: saved.eventTag,
          deliverableCode: null,
          preEts: false,
          status: "completed",
          partnerTypes: [],
          reportParagraph: "",
          pasteTarget: "",
          quarterKey: "",
          assignee: "niko",
          source: "quick-capture",
          notes: talked,
          archivedAt: null,
        }));
      }

      if (isNew && addAnother) {
        ctx.announce(COPY.quickCaptureSavedToast(saved.contactName || saved.org, formatDisplayDate(saved.nextFollowUpDate)));
        carryForwardTag = draft.eventTag;
        carryForwardProng = draft.prong;
        await mount(main, ctx, ["new"], {});
        main.querySelector("#f-org")?.focus();
      } else {
        ctx.announce(isNew ? `Saved. ${draft.org} added.` : `Saved changes to ${draft.org}.`);
        // New (single Save, no add-another): back to the list, matching v1's
        // partner-form behavior (unchanged by this delta). Edit: back to the
        // character card, since that is now the screen an edit is reached
        // from (View/Edit press-menus both point here after v2 section 3.1).
        ctx.navigate(isNew ? "#/partners" : `#/partners/${saved.id}`);
      }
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
