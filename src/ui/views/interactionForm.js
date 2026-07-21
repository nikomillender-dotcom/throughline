// "Add an interaction" (frontend-spec-v2.md section 4, extended by v2.1
// sections 1.2/1.3/6) + logging an interaction from the character card (E3).
// An interaction is a logged touch attached to ONE partner that ALSO
// advances that partner's cadence, exactly like triage "Log it". Routes:
// #/interaction/new (partner picker first) and #/interaction/new?contactId=<id>
// (pre-selected, from the card).
//
// v2.1 S2 (frontend-spec-v2.1.md section 1.2, THE C1 bug fix): this is the
// SECOND of the two v2 contact.promise writers this round retires (the
// first, partnerForm.js, was slimmed away entirely). The promise now goes
// onto the ACTIVITY via saveActivity, never onto the contact. Save order is
// load-bearing: saveContact (the cadence advance: lastContactDate,
// stage-step, cadence nextFollowUpDate) runs FIRST, then saveActivity runs
// LAST, because saveActivity's own promise-projection recompute reconciles
// nextFollowUpDate to the promise due date (INV-6) and must have the final
// word. Reversing this order silently loses the promise pin.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";
import { todayStr, formatDisplayDate } from "../../store/dateUtil.js";
import { advanceOnTouch } from "../../store/cadence.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { coercePromiseFields } from "../../store/validators.js";
import { partnerLabel, partnerMatches } from "../partnerLabel.js";
import { promisePromptDialog } from "../components/promisePrompt.js";

export async function mount(main, ctx, params, opts = {}) {
  const preselectedId = opts.query?.contactId || null;
  // v3 ADDITIVE (frontend-spec-v3.md section 6.2, "linked interactions"):
  // when arriving from an event card's "Log an interaction here", the
  // saved activity's eventTag is the EVENT's name instead of the contact's
  // own eventTag, so it later shows up in that event's linked-interactions
  // list (Activity has no formal eventId in the frozen v2.1 contract; the
  // existing free-text eventTag field IS the bridge, matching the same
  // mechanism already used for "where you met" tagging elsewhere).
  // Absent (the normal case), behavior is byte-identical to before.
  const eventTagOverride = opts.query?.eventTag ? decodeURIComponent(opts.query.eventTag) : null;
  const activeContacts = await ctx.store.listContacts({ status: "active" });
  const settings = await ctx.store.getSettings();

  let contact = preselectedId ? await ctx.store.getContact(preselectedId) : null;

  main.innerHTML = `
    <h1>Add an interaction</h1>
    ${!contact ? `
      <div class="field" id="picker-wrap">
        <label for="ia-search">Search partners</label>
        <input type="search" id="ia-search" placeholder="Type organization or contact name">
        <label for="ia-partner-select" style="margin-top:var(--sp-2)">Partner</label>
        <select id="ia-partner-select" required>
          <option value="">Choose a partner</option>
          ${activeContacts.map((c) => `<option value="${c.id}">${escapeHtml(partnerLabel(c))}</option>`).join("")}
        </select>
      </div>` : ""}

    <form id="ia-form" novalidate ${contact ? "" : "hidden"}>
      <p class="meta" id="ia-partner-label">${contact ? escapeHtml(partnerLabel(contact)) : ""}</p>

      <div class="field">
        <label for="ia-what">What was said</label>
        <textarea id="ia-what" maxlength="500"></textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="ia-what-warning" hidden></p>
      </div>
      <div class="field">
        <label for="ia-where">Where I saw them</label>
        <input type="text" id="ia-where" maxlength="120">
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="ia-where-warning" hidden></p>
      </div>

      <fieldset class="field">
        <legend>Promise</legend>
        <div class="field">
          <label for="ia-promise">${escapeHtml(COPY.promiseFieldLabel)}</label>
          <textarea id="ia-promise" maxlength="280"></textarea>
          <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
          <p class="field__warning" id="ia-promise-warning" hidden></p>
        </div>
        <div class="field">
          <label for="ia-promise-date">${escapeHtml(COPY.promiseDateFieldLabel)} (optional)</label>
          <input type="date" id="ia-promise-date">
          <p class="field__help">If you set this, it becomes the follow-up date.</p>
        </div>
      </fieldset>

      <div class="btn-row">
        <button type="submit" class="btn btn--primary">${escapeHtml(COPY.save)}</button>
        <a class="btn btn--link" href="#/today">Cancel</a>
      </div>
    </form>
  `;

  function wirePII(fieldId, warningId) {
    const field = main.querySelector(`#${fieldId}`);
    const warning = main.querySelector(`#${warningId}`);
    field.addEventListener("blur", () => {
      const flagged = looksLikeStudentPII(field.value);
      warning.hidden = !flagged;
      warning.textContent = flagged ? COPY.piiSoftWarning : "";
    });
  }
  // Frederick finding 8: all three freehand fields get the PII soft-warning.
  wirePII("ia-what", "ia-what-warning");
  wirePII("ia-where", "ia-where-warning");
  wirePII("ia-promise", "ia-promise-warning");

  const form = main.querySelector("#ia-form");

  if (!contact) {
    const searchInput = main.querySelector("#ia-search");
    const select = main.querySelector("#ia-partner-select");
    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim();
      Array.from(select.options).forEach((opt) => {
        if (!opt.value) return;
        const c = activeContacts.find((x) => x.id === opt.value);
        opt.hidden = !partnerMatches(c, q);
      });
    });
    select.addEventListener("change", async () => {
      if (!select.value) { form.hidden = true; return; }
      contact = await ctx.store.getContact(select.value);
      if (!contact) return;
      main.querySelector("#ia-partner-label").textContent = partnerLabel(contact);
      // v2.1: the promise field is a FRESH per-interaction field now, not a
      // continuation of contact.promise (that was the v2 overwrite bug this
      // round retires). It starts empty on every new interaction.
      form.hidden = false;
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!contact) return;

    const what = main.querySelector("#ia-what").value.trim();
    const where = main.querySelector("#ia-where").value.trim();
    const promiseInput = main.querySelector("#ia-promise").value.trim();
    const promiseDateInput = main.querySelector("#ia-promise-date").value;
    const { promise, promiseDueDate, promiseStatus } = coercePromiseFields(promiseInput, promiseDateInput, "open");

    const today = todayStr();
    const title = what ? what.slice(0, 120) : `Talked with ${contact.org}`;
    const noteLines = [];
    if (where) noteLines.push(`Where: ${where}`);
    if (what) noteLines.push(what);
    const notes = noteLines.join("\n");

    // v2.1 C2 (section 1.3): "new or replaces?" fires ONLY when this
    // interaction carries a non-empty promise AND the partner already has
    // EXACTLY ONE open promise. Zero open -> just save. Two or more open ->
    // just save as new (ambiguous which one it would replace, so we do not ask).
    let replaceOldActivity = null;
    if (promise) {
      const existingActivities = await ctx.store.listActivities({ contactId: contact.id });
      const openPromises = existingActivities.filter((a) => a.promiseStatus === "open");
      if (openPromises.length === 1) {
        const old = openPromises[0];
        const choice = await promisePromptDialog({
          name: contact.contactName || contact.org,
          oldPromiseText: old.promise,
        });
        if (choice === "replaces") replaceOldActivity = old;
      }
    }

    // S2: the cadence advance uses the contact's EXISTING promise projection
    // (from before this save); it never carries the NEW promise text/date.
    const updates = advanceOnTouch(contact, settings.cadenceDefaults, today);

    await ctx.withLocalMutation(async () => {
      // S2 order (load-bearing): saveContact (cadence advance) FIRST...
      await ctx.store.saveContact({ ...contact, ...updates });
      // ...saveActivity (the promise + its projection recompute) LAST, so
      // the projection has the final word on nextFollowUpDate (INV-6).
      await ctx.store.saveActivity({
        contactIds: [contact.id],
        date: today,
        title,
        prong: contact.prong,
        eventTag: eventTagOverride || contact.eventTag || "",
        deliverableCode: null,
        preEts: false,
        status: "completed",
        partnerTypes: [],
        reportParagraph: "",
        pasteTarget: "",
        quarterKey: "",
        assignee: "niko",
        source: "manual",
        notes,
        promise,
        promiseDueDate,
        promiseStatus,
        archivedAt: null,
      });

      // S6: "It replaces the old one" -> save the NEW activity FIRST
      // (already done above), THEN clear the OLD. If the clear fails, the
      // partner is left with TWO open promises, which is exactly the
      // non-destructive "It's a new promise" outcome (the card shows both,
      // the user resolves it there), never a lost-new-plus-cleared-old mess.
      if (replaceOldActivity) {
        try {
          await ctx.store.updateActivityPromise(
            replaceOldActivity.id,
            replaceOldActivity.promise,
            replaceOldActivity.promiseDueDate,
            "cleared"
          );
        } catch {
          ctx.announce(COPY.promisePromptClearFailed);
        }
      }
    });

    ctx.announce(COPY.loggedToast(formatDisplayDate(updates.nextFollowUpDate)));
    ctx.navigate(preselectedId ? `#/partners/${contact.id}` : "#/today");
  });
}
