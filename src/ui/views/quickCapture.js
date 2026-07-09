import { COPY } from "../copy.js";
import { PRONG_META } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr, addDays, formatDisplayDate, daysBetween } from "../../store/dateUtil.js";
import { deriveNextActionText } from "../../store/actionText.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";

let carryForwardTag = "";
let carryForwardProng = "community";

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();
  const today = todayStr();
  const defaultNextDate = addDays(today, settings.cadenceDefaults.new);

  main.innerHTML = `
    <h1>Quick capture</h1>
    <p class="meta">${escapeHtml(COPY.quickCaptureHint)}</p>
    <form id="qc-form" novalidate>
      <div class="field">
        <label for="qc-tag">Event tag (optional)</label>
        <input type="text" id="qc-tag" maxlength="60" placeholder="e.g. State Fair 2026" value="${escapeHtml(carryForwardTag)}">
      </div>
      <div class="field">
        <label for="qc-name">Contact name</label>
        <input type="text" id="qc-name" maxlength="80">
      </div>
      <div class="field">
        <label for="qc-org">Organization</label>
        <input type="text" id="qc-org" maxlength="120" required>
      </div>
      <fieldset class="field">
        <legend>Prong</legend>
        <div class="segmented">
          ${["community", "school", "employer"].map((p) => `
            <label>
              <input type="radio" name="qc-prong" value="${p}" ${carryForwardProng === p ? "checked" : ""} required>
              ${escapeHtml(PRONG_META[p].label)}
            </label>`).join("")}
        </div>
      </fieldset>
      <div class="field">
        <label for="qc-talked">What did you talk about?</label>
        <input type="text" id="qc-talked" maxlength="200">
      </div>
      <div class="field">
        <label for="qc-promise">What did you promise?</label>
        <input type="text" id="qc-promise" maxlength="200">
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="qc-promise-warning" hidden></p>
      </div>
      <div class="field">
        <label for="qc-email">Email</label>
        <input type="email" id="qc-email">
      </div>
      <div class="field">
        <label for="qc-phone">Phone</label>
        <input type="tel" id="qc-phone">
      </div>

      <div class="qc-preview" id="qc-preview">${escapeHtml(COPY.quickCaptureNextDatePreview(formatDisplayDate(defaultNextDate, { withWeekday: true }), `in ${settings.cadenceDefaults.new} days`))}</div>
      <div class="field">
        <label for="qc-next-date">First follow-up date</label>
        <input type="date" id="qc-next-date" value="${defaultNextDate}">
      </div>

      <div class="btn-row">
        <button type="submit" class="btn btn--primary" id="qc-save-another">${escapeHtml(COPY.saveAndAddAnother)}</button>
        <button type="submit" class="btn btn--tonal" id="qc-save">${escapeHtml(COPY.save)}</button>
      </div>
    </form>
  `;

  const form = main.querySelector("#qc-form");
  const nameField = main.querySelector("#qc-name");
  const orgField = main.querySelector("#qc-org");
  const nextDateField = main.querySelector("#qc-next-date");
  const previewEl = main.querySelector("#qc-preview");

  nextDateField.addEventListener("change", () => {
    const days = daysBetween(today, nextDateField.value);
    const relative = days === 0 ? "today" : days === 1 ? "tomorrow" : days < 0 ? `${Math.abs(days)} days ago` : `in ${days} days`;
    previewEl.textContent = COPY.quickCaptureNextDatePreview(formatDisplayDate(nextDateField.value, { withWeekday: true }), relative);
  });

  const promiseField = main.querySelector("#qc-promise");
  const promiseWarning = main.querySelector("#qc-promise-warning");
  promiseField.addEventListener("blur", () => {
    const flagged = looksLikeStudentPII(promiseField.value);
    promiseWarning.hidden = !flagged;
    promiseWarning.textContent = flagged ? COPY.piiSoftWarning : "";
  });

  let addAnother = false;
  main.querySelector("#qc-save-another").addEventListener("click", () => { addAnother = true; });
  main.querySelector("#qc-save").addEventListener("click", () => { addAnother = false; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!orgField.value.trim()) { orgField.focus(); return; }
    const prongEl = main.querySelector('input[name="qc-prong"]:checked');
    const tag = main.querySelector("#qc-tag").value.trim();
    const talked = main.querySelector("#qc-talked").value.trim();
    const promise = promiseField.value.trim();

    const draft = {
      org: orgField.value.trim(),
      contactName: nameField.value.trim(),
      email: main.querySelector("#qc-email").value.trim(),
      phone: main.querySelector("#qc-phone").value.trim(),
      prong: prongEl ? prongEl.value : "community",
      stage: "new",
      lastContactDate: today,
      promise,
      promiseDueDate: null,
      nextFollowUpDate: nextDateField.value || defaultNextDate,
      assignee: settings.currentUser,
      notes: tag ? `Event: ${tag}` : "",
      status: "active",
      archivedReason: "",
      archivedAt: null,
      sequenceId: null,
      sequenceStep: null,
      cadenceOverrideDays: null,
      calendarDirty: true,
      icsSequence: 0,
    };
    draft.nextActionText = deriveNextActionText(draft);

    const saved = await ctx.withLocalMutation(() => ctx.store.saveContact(draft));
    await ctx.withLocalMutation(() => ctx.store.saveActivity({
      contactId: saved.id,
      date: today,
      title: talked ? `Met ${saved.org}: ${talked}` : `Met ${saved.org}`,
      prong: saved.prong,
      deliverableCode: null,
      preEts: false,
      status: "completed",
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: "",
      assignee: settings.currentUser,
      source: "quick-capture",
      notes: tag ? `Event: ${tag}` : "",
    }));

    ctx.announce(COPY.quickCaptureSavedToast(saved.contactName || saved.org, formatDisplayDate(saved.nextFollowUpDate)));

    if (addAnother) {
      carryForwardTag = tag;
      carryForwardProng = draft.prong;
      await mount(main, ctx);
      main.querySelector("#qc-name")?.focus();
    } else {
      ctx.navigate("#/today");
    }
  });
}
