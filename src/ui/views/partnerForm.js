// The consolidated partner form (frontend-spec-v2.md section 6, SLIMMED by
// v2.1 E1/E2/E3). Quick Capture is retired; its "add fast, keep momentum"
// loop (save-and-add-another + event-tag/prong carry-forward) lives here,
// reached at #/partners/new (add) and #/partners/:id/edit (edit).
//
// v2.1 E1 (frontend-spec-v2.1.md section 7): creation stops after "where you
// met (optional)" + notes. The follow-up RHYTHM control, the PROMISE field,
// and "what was said" moved OUT of partner creation into the first logged
// interaction (interactionForm.js), where they belong conceptually. There is
// no auto "Met" activity on creation anymore; the event tag just lives on
// the contact, and the FIRST real activity is the first logged interaction.
// Editing keeps full control over lastContactDate / next-follow-up date /
// rhythm; the promise field is retired from THIS form entirely (both
// create and edit) because contact.promise is now a maintained projection
// the UI never writes directly (the "one writer" rule, S2).
//
// v2.1 E3 / supersedes the v2 L2 ruling (2026-07-10, "new -> list"): plain
// [Save] on a NEW partner now navigates to that partner's CARD (not the
// list) with a one-time first-interaction nudge, because the stage seed
// (section 4) makes a fresh card meaningful instead of barren. [Save and
// add another] is unaffected. Edit [Save] still -> the card.
import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, DROP_REASONS } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr, formatDisplayDate } from "../../store/dateUtil.js";
import { startingPointDays, suggestedNextDate, rhythmPhrase } from "../../store/cadence.js";
import { deriveNextActionText } from "../../store/actionText.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { emptyContactDraft } from "../../store/validators.js";
import { ValidationError } from "../../store/validators.js";
import { mountOrgAutocomplete } from "../components/orgAutocomplete.js";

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
  // v2.1 (section 10): the RAW org list (WITH duplicates) so the combobox
  // can rank suggestions by frequency, not just alpha.
  const orgOptionsRaw = [...allContacts, ...archivedContacts].map((c) => c.org).filter(Boolean);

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
        <input type="text" id="f-org" maxlength="120" required value="${escapeHtml(contact.org)}">
      </div>
      <div class="field">
        <label for="f-contact-name">Contact name</label>
        <input type="text" id="f-contact-name" maxlength="80" value="${escapeHtml(contact.contactName)}">
      </div>
      <div class="field">
        <label for="f-job-title">Job title</label>
        <input type="text" id="f-job-title" maxlength="80" value="${escapeHtml(contact.jobTitle)}">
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
        <label for="f-email">Email</label>
        <input type="email" id="f-email" value="${escapeHtml(contact.email)}">
      </div>
      <div class="field">
        <label for="f-phone">Phone</label>
        <input type="tel" id="f-phone" value="${escapeHtml(contact.phone)}">
      </div>

      ${!isNew ? `
      <div class="field">
        <label for="f-last-contact">Last conversation</label>
        <input type="date" id="f-last-contact" value="${contact.lastContactDate || ""}">
      </div>` : ""}

      <fieldset class="field event-fieldset">
        <legend>Where you met (optional)</legend>
        <div class="field">
          <label for="f-event-tag">Event</label>
          <input type="text" id="f-event-tag" maxlength="80" placeholder="e.g. State Fair 2026" value="${escapeHtml(contact.eventTag)}">
        </div>
      </fieldset>

      ${!isNew ? `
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
      </div>` : ""}

      <div class="field">
        <label for="f-notes">Notes</label>
        <textarea id="f-notes" maxlength="1000">${escapeHtml(contact.notes)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="notes-warning" hidden></p>
      </div>

      ${isNew ? `
      <p class="qc-preview" id="qc-preview"></p>` : ""}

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

  // v2.1 (F1, section 10): the org field is now a custom ARIA combobox, not
  // a native <datalist> (which renders no suggestions on mobile Safari /
  // Chrome-on-iOS). Free text always still works.
  mountOrgAutocomplete({
    input: main.querySelector("#f-org"),
    getOrgs: () => orgOptionsRaw,
    announce: ctx.announce,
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
  wirePIIWarning("f-notes", "notes-warning");

  let nextDateInput = null;
  let nextDateError = null;
  let useSuggestedBtn = null;
  let overrideInput = null;

  if (isNew) {
    // v2.1 E1: no date picker, no rhythm control on creation. INV-1 is
    // satisfied without asking for a date: a live read-only preview of the
    // auto-suggested first follow-up, driven by the stage picker.
    const previewEl = main.querySelector("#qc-preview");
    const refreshPreview = () => {
      const draftForPreview = { stage: stageSelect.value, cadenceOverrideDays: null, promiseDueDate: null };
      const dateVal = suggestedNextDate(draftForPreview, settings.cadenceDefaults);
      const days = startingPointDays(draftForPreview, settings.cadenceDefaults);
      previewEl.textContent = COPY.quickCaptureNextDatePreview(formatDisplayDate(dateVal, { withWeekday: true }), `in ${days} days`);
    };
    refreshPreview();
    stageSelect.addEventListener("change", refreshPreview);
  } else {
    // Edit (and restore) keeps full control: next-follow-up date + rhythm.
    nextDateInput = main.querySelector("#f-next-date");
    nextDateError = main.querySelector("#next-date-error");
    useSuggestedBtn = main.querySelector("#use-suggested");
    overrideInput = main.querySelector("#f-cadence-override");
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

    useSuggestedBtn.addEventListener("click", () => {
      const draft = readForm();
      const suggested = suggestedNextDate(draft, settings.cadenceDefaults);
      nextDateInput.value = suggested;
      nextDateError.hidden = true;
      nextDateInput.removeAttribute("aria-invalid");
      useSuggestedBtn.hidden = true;
    });
  }

  function readForm() {
    const prongEl = main.querySelector('input[name="f-prong"]:checked');
    const base = {
      ...contact,
      org: main.querySelector("#f-org").value.trim(),
      contactName: main.querySelector("#f-contact-name").value.trim(),
      jobTitle: main.querySelector("#f-job-title").value.trim(),
      email: main.querySelector("#f-email").value.trim(),
      phone: main.querySelector("#f-phone").value.trim(),
      prong: prongEl ? prongEl.value : contact.prong,
      stage: stageSelect.value,
      eventTag: main.querySelector("#f-event-tag").value.trim(),
      assignee: "niko", // v2: dormant, always stamped, never shown
      notes: main.querySelector("#f-notes").value.trim(),
    };
    if (isNew) {
      base.lastContactDate = null;
      base.cadenceOverrideDays = null;
      base.nextFollowUpDate = suggestedNextDate(base, settings.cadenceDefaults);
    } else {
      base.lastContactDate = main.querySelector("#f-last-contact").value || null;
      base.nextFollowUpDate = nextDateInput.value || "";
      base.cadenceOverrideDays = overrideInput.hidden || overrideInput.value === "" ? null : Number(overrideInput.value);
    }
    return base;
  }

  let addAnother = false;
  const saveAndAddBtn = main.querySelector("#save-and-add-another");
  if (saveAndAddBtn) saveAndAddBtn.addEventListener("click", () => { addAnother = true; });
  main.querySelector("#save-btn").addEventListener("click", () => { addAnother = false; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const draft = readForm();

    // INV-1, enforced here in the UI as fast feedback (the adapter also
    // enforces it). Only reachable in edit/restore mode; creation always
    // supplies a valid auto-suggested date.
    if (!isNew && draft.status !== "archived" && !draft.nextFollowUpDate) {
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

      // v2.1 E1: no auto "Met" activity on creation anymore. The event tag
      // just lives on the contact; the first REAL activity is the first
      // logged interaction (nudged below).

      if (isNew && addAnother) {
        ctx.announce(COPY.quickCaptureSavedToast(saved.contactName || saved.org, formatDisplayDate(saved.nextFollowUpDate)));
        carryForwardTag = draft.eventTag;
        carryForwardProng = draft.prong;
        await mount(main, ctx, ["new"], {});
        main.querySelector("#f-org")?.focus();
      } else if (isNew) {
        // v2.1 E3 (supersedes the v2 "new -> list" ruling): plain Save on a
        // new partner lands on the CARD with a one-time first-interaction nudge.
        ctx.announce(`Saved. ${draft.org} added.`);
        ctx.navigate(`#/partners/${saved.id}?nudge=1`);
      } else {
        ctx.announce(`Saved changes to ${draft.org}.`);
        ctx.navigate(`#/partners/${saved.id}`);
      }
    } catch (err) {
      if (err instanceof ValidationError) {
        if (nextDateError) {
          nextDateError.hidden = false;
          nextDateError.textContent = err.problems.join(" ");
          nextDateInput?.focus();
        } else {
          ctx.announce(err.problems.join(" "));
        }
      } else if (nextDateError) {
        nextDateError.hidden = false;
        nextDateError.textContent = "Could not save. Please try again.";
      } else {
        ctx.announce("Could not save. Please try again.");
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
