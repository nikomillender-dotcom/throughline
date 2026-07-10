// "Add an interaction" (frontend-spec-v2.md section 4) + logging an
// interaction from the character card (E3). An interaction is a logged
// touch attached to ONE partner that ALSO advances that partner's cadence,
// exactly like triage "Log it". Routes: #/interaction/new (partner picker
// first) and #/interaction/new?contactId=<id> (pre-selected, from the card).
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";
import { todayStr, formatDisplayDate } from "../../store/dateUtil.js";
import { advanceOnTouch } from "../../store/cadence.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";

export async function mount(main, ctx, params, opts = {}) {
  const preselectedId = opts.query?.contactId || null;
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
          ${activeContacts.map((c) => `<option value="${c.id}">${escapeHtml(c.org)}${c.contactName ? ` (${escapeHtml(c.contactName)})` : ""}</option>`).join("")}
        </select>
      </div>` : ""}

    <form id="ia-form" novalidate ${contact ? "" : "hidden"}>
      <p class="meta" id="ia-partner-label">${contact ? escapeHtml(contact.org) : ""}</p>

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
      <div class="field">
        <label for="ia-promise">Promises made</label>
        <textarea id="ia-promise" maxlength="300">${contact ? escapeHtml(contact.promise) : ""}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="ia-promise-warning" hidden></p>
      </div>
      <div class="field">
        <label for="ia-promise-date">Promise due date (optional)</label>
        <input type="date" id="ia-promise-date" value="${contact && contact.promiseDueDate ? contact.promiseDueDate : ""}">
        <p class="field__help">If you set this, it becomes the follow-up date.</p>
      </div>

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
  // Frederick finding 8: all three interaction fields get the PII soft-warning.
  wirePII("ia-what", "ia-what-warning");
  wirePII("ia-where", "ia-where-warning");
  wirePII("ia-promise", "ia-promise-warning");

  const form = main.querySelector("#ia-form");

  if (!contact) {
    const searchInput = main.querySelector("#ia-search");
    const select = main.querySelector("#ia-partner-select");
    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      Array.from(select.options).forEach((opt) => {
        if (!opt.value) return;
        const c = activeContacts.find((x) => x.id === opt.value);
        const matches = !q || c.org.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q);
        opt.hidden = !matches;
      });
    });
    select.addEventListener("change", async () => {
      if (!select.value) { form.hidden = true; return; }
      contact = await ctx.store.getContact(select.value);
      if (!contact) return;
      main.querySelector("#ia-partner-label").textContent = contact.org;
      main.querySelector("#ia-promise").value = contact.promise || "";
      main.querySelector("#ia-promise-date").value = contact.promiseDueDate || "";
      form.hidden = false;
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!contact) return;

    const what = main.querySelector("#ia-what").value.trim();
    const where = main.querySelector("#ia-where").value.trim();
    const promise = main.querySelector("#ia-promise").value.trim();
    const promiseDueDateInput = main.querySelector("#ia-promise-date").value;
    // "if the user gives a date" (section 4): only override when provided,
    // never silently clear an existing promise date on a quick log.
    const promiseDueDate = promiseDueDateInput || contact.promiseDueDate;

    const today = todayStr();
    const title = what ? what.slice(0, 120) : `Talked with ${contact.org}`;
    const noteLines = [];
    if (where) noteLines.push(`Where: ${where}`);
    if (what) noteLines.push(what);
    const notes = noteLines.join("\n");

    const contactForAdvance = { ...contact, promise, promiseDueDate };
    const updates = advanceOnTouch(contactForAdvance, settings.cadenceDefaults, today);

    await ctx.withLocalMutation(async () => {
      await ctx.store.saveContact({ ...contactForAdvance, ...updates });
      await ctx.store.saveActivity({
        contactIds: [contact.id],
        date: today,
        title,
        prong: contact.prong,
        eventTag: contact.eventTag || "",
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
        archivedAt: null,
      });
    });

    ctx.announce(COPY.loggedToast(formatDisplayDate(updates.nextFollowUpDate)));
    ctx.navigate(preselectedId ? `#/partners/${contact.id}` : "#/today");
  });
}
