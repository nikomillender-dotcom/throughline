// The manual "Log an activity" form, now its own screen (frontend-spec-v2.md
// section 7.6), route #/activity/new. Gains a partner picker that attaches
// to ANY number of partners (Niko's Next Fest example: one activity, many
// participating partners). contactIds may be empty (a broad, unattached
// activity).
import { COPY } from "../copy.js";
import { PRONG_META, ACTIVITY_STATUS_LABELS } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr } from "../../store/dateUtil.js";
import { quarterKeyFor } from "../../store/quarterUtil.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { partnerLabel, partnerMatches } from "../partnerLabel.js";

export async function mount(main, ctx) {
  const activeContacts = await ctx.store.listContacts({ status: "active" });
  const selected = new Map(); // id -> "Name (Org)" label, preserves the order picked

  main.innerHTML = `
    <h1>${escapeHtml(COPY.logActivity)}</h1>
    <form id="act-form" novalidate>
      <div class="field">
        <label for="act-title">Title</label>
        <input type="text" id="act-title" maxlength="120" required>
      </div>
      <div class="field">
        <label for="act-date">Date</label>
        <input type="date" id="act-date" value="${todayStr()}" required>
      </div>
      <fieldset class="field">
        <legend>Prong</legend>
        <div class="segmented">
          ${["community", "school", "employer"].map((p) => `
            <label><input type="radio" name="act-prong" value="${p}" ${p === "community" ? "checked" : ""}> ${escapeHtml(PRONG_META[p].label)}</label>`).join("")}
        </div>
      </fieldset>
      <fieldset class="field">
        <legend>Pre-ETS</legend>
        <div class="segmented">
          <label><input type="radio" name="act-preets" value="yes"> Yes</label>
          <label><input type="radio" name="act-preets" value="no" checked> No</label>
        </div>
      </fieldset>
      <div class="field">
        <label for="act-status">Status</label>
        <select id="act-status">
          <option value="completed">${escapeHtml(ACTIVITY_STATUS_LABELS.completed)}</option>
          <option value="groundwork">${escapeHtml(ACTIVITY_STATUS_LABELS.groundwork)}</option>
        </select>
      </div>

      <fieldset class="field">
        <legend>Partners (attach to any number, or none)</legend>
        <input type="search" id="act-partner-search" placeholder="Search organizations">
        <div id="act-partner-chips" class="chip-picker__selected"></div>
        <ul id="act-partner-list" class="chip-picker__list"></ul>
      </fieldset>

      <div class="field">
        <label for="act-notes">Notes</label>
        <textarea id="act-notes" maxlength="500"></textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="act-notes-warning" hidden></p>
      </div>
      <div class="btn-row">
        <button type="submit" class="btn btn--primary">Save activity</button>
        <a class="btn btn--link" href="#/log">Cancel</a>
      </div>
    </form>
  `;

  const chipsWrap = main.querySelector("#act-partner-chips");
  const listWrap = main.querySelector("#act-partner-list");
  const searchInput = main.querySelector("#act-partner-search");

  function renderChips() {
    chipsWrap.innerHTML = [...selected.entries()].map(([id, label]) => `
      <button type="button" class="chip chip--removable" data-remove-partner="${id}">
        ${escapeHtml(label)} <span aria-hidden="true">&times;</span>
        <span class="visually-hidden">Remove ${escapeHtml(label)}</span>
      </button>`).join("");
    chipsWrap.querySelectorAll("[data-remove-partner]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selected.delete(btn.dataset.removePartner);
        renderChips();
        renderList();
      });
    });
  }

  function renderList() {
    const q = searchInput.value.trim();
    const filtered = activeContacts.filter((c) => !selected.has(c.id) && partnerMatches(c, q));
    // v2.1 (B4, section 6): "Name (Organization)" everywhere a partner is
    // picked, person-first, this is a networking app.
    listWrap.innerHTML = filtered.slice(0, 25).map((c) => `
      <li>
        <label class="chip-picker__option">
          <input type="checkbox" data-add-partner="${c.id}" data-label="${escapeHtml(partnerLabel(c))}">
          ${escapeHtml(partnerLabel(c))}
        </label>
      </li>`).join("");
    listWrap.querySelectorAll("[data-add-partner]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) {
          selected.set(cb.dataset.addPartner, cb.dataset.label);
          renderChips();
          renderList();
        }
      });
    });
  }

  searchInput.addEventListener("input", renderList);
  renderChips();
  renderList();

  const notesField = main.querySelector("#act-notes");
  const notesWarning = main.querySelector("#act-notes-warning");
  notesField.addEventListener("blur", () => {
    const flagged = looksLikeStudentPII(notesField.value);
    notesWarning.hidden = !flagged;
    notesWarning.textContent = flagged ? COPY.piiSoftWarning : "";
  });

  main.querySelector("#act-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = main.querySelector("#act-title").value.trim();
    const date = main.querySelector("#act-date").value;
    if (!title || !date) return;
    const prongEl = main.querySelector('input[name="act-prong"]:checked');
    const preEtsEl = main.querySelector('input[name="act-preets"]:checked');

    await ctx.withLocalMutation(() => ctx.store.saveActivity({
      contactIds: [...selected.keys()],
      date,
      title,
      prong: prongEl ? prongEl.value : "community",
      eventTag: "",
      deliverableCode: null,
      preEts: preEtsEl ? preEtsEl.value === "yes" : false,
      status: main.querySelector("#act-status").value,
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: quarterKeyFor(date),
      assignee: "niko",
      source: "manual",
      notes: notesField.value.trim(),
      archivedAt: null,
    }));
    ctx.announce("Activity logged.");
    ctx.navigate("#/log");
  });
}
