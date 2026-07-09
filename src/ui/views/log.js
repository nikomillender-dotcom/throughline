import { PRONG_META } from "../constants.js";
import { PRONG_ICON } from "../components/icons.js";
import { escapeHtml } from "../dom.js";
import { formatDisplayDate, todayStr } from "../../store/dateUtil.js";
import { quarterKeyFor, formatQuarterKey } from "../../store/quarterUtil.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { COPY } from "../copy.js";

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();
  const all = await ctx.store.listActivities();
  const quarters = [...new Set(all.map((a) => a.quarterKey))].sort().reverse();

  const state = { quarter: "all", prong: "all", preEts: "all" };

  main.innerHTML = `
    <h1>Activity log</h1>
    <p class="meta">This is a record of what happened. There is no report or summary here yet, just the history for later.</p>

    <details class="card" id="log-form-wrap">
      <summary style="cursor:pointer; font-weight:700;">Log an activity</summary>
      <form id="log-form" novalidate style="margin-top: var(--sp-3)">
        <div class="field">
          <label for="la-title">Title</label>
          <input type="text" id="la-title" maxlength="120" required>
        </div>
        <div class="field">
          <label for="la-date">Date</label>
          <input type="date" id="la-date" value="${todayStr()}" required>
        </div>
        <fieldset class="field">
          <legend>Prong</legend>
          <div class="segmented">
            ${["community", "school", "employer"].map((p) => `
              <label><input type="radio" name="la-prong" value="${p}" ${p === "community" ? "checked" : ""}> ${escapeHtml(PRONG_META[p].label)}</label>`).join("")}
          </div>
        </fieldset>
        <fieldset class="field">
          <legend>Pre-ETS</legend>
          <div class="segmented">
            <label><input type="radio" name="la-preets" value="yes"> Yes</label>
            <label><input type="radio" name="la-preets" value="no" checked> No</label>
          </div>
        </fieldset>
        <div class="field">
          <label for="la-status">Status</label>
          <select id="la-status">
            <option value="completed">Completed</option>
            <option value="groundwork">Groundwork</option>
          </select>
        </div>
        <div class="field">
          <label for="la-notes">Notes</label>
          <textarea id="la-notes" maxlength="500"></textarea>
          <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
          <p class="field__warning" id="la-notes-warning" hidden></p>
        </div>
        <div class="btn-row">
          <button type="submit" class="btn btn--primary">Save activity</button>
        </div>
      </form>
    </details>

    <div class="filter-row" role="group" aria-label="Filter by quarter" style="margin-top: var(--sp-4)">
      <button class="chip-btn" data-f="quarter" data-v="all" aria-pressed="true">All quarters</button>
      ${quarters.map((q) => `<button class="chip-btn" data-f="quarter" data-v="${q}" aria-pressed="false">${escapeHtml(formatQuarterKey(q))}</button>`).join("")}
    </div>
    <div class="filter-row" role="group" aria-label="Filter by prong">
      <button class="chip-btn" data-f="prong" data-v="all" aria-pressed="true">All prongs</button>
      ${["community", "school", "employer"].map((p) => `<button class="chip-btn" data-f="prong" data-v="${p}" aria-pressed="false">${escapeHtml(PRONG_META[p].label)}</button>`).join("")}
    </div>
    <div class="filter-row" role="group" aria-label="Filter by Pre-ETS">
      <button class="chip-btn" data-f="preEts" data-v="all" aria-pressed="true">All</button>
      <button class="chip-btn" data-f="preEts" data-v="yes" aria-pressed="false">Pre-ETS</button>
      <button class="chip-btn" data-f="preEts" data-v="no" aria-pressed="false">Not Pre-ETS</button>
    </div>

    <ul class="partner-list" id="log-list" style="list-style:none; padding:0; margin-top: var(--sp-3)"></ul>
  `;

  main.querySelectorAll("[data-f]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.f;
      state[key] = btn.dataset.v;
      main.querySelectorAll(`[data-f="${key}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderList();
    });
  });

  async function renderList() {
    const filter = {};
    if (state.quarter !== "all") filter.quarterKey = state.quarter;
    if (state.prong !== "all") filter.prong = state.prong;
    if (state.preEts !== "all") filter.preEts = state.preEts === "yes";
    const list = await ctx.store.listActivities(filter);
    const ul = main.querySelector("#log-list");
    if (list.length === 0) {
      ul.innerHTML = `<li class="meta" style="padding: var(--sp-4) 0">No activity logged yet for this filter.</li>`;
      return;
    }
    ul.innerHTML = list.map((a) => `
      <li class="log-row">
        <div class="log-row__title">${escapeHtml(a.title)}</div>
        <div class="log-row__meta">
          <span>${escapeHtml(formatDisplayDate(a.date))}</span>
          <span class="chip chip--prong-${a.prong}">${PRONG_ICON[a.prong]()}${escapeHtml(PRONG_META[a.prong].label)}</span>
          ${a.preEts ? `<span class="chip chip--muted">Pre-ETS</span>` : ""}
          <span class="chip chip--muted">${a.status === "completed" ? "Completed" : "Groundwork"}</span>
        </div>
      </li>`).join("");
  }

  const notesField = main.querySelector("#la-notes");
  const notesWarning = main.querySelector("#la-notes-warning");
  notesField.addEventListener("blur", () => {
    const flagged = looksLikeStudentPII(notesField.value);
    notesWarning.hidden = !flagged;
    notesWarning.textContent = flagged ? COPY.piiSoftWarning : "";
  });

  main.querySelector("#log-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = main.querySelector("#la-title").value.trim();
    const date = main.querySelector("#la-date").value;
    if (!title || !date) return;
    const prongEl = main.querySelector('input[name="la-prong"]:checked');
    const preEtsEl = main.querySelector('input[name="la-preets"]:checked');
    await ctx.withLocalMutation(() => ctx.store.saveActivity({
      contactId: null,
      date,
      title,
      prong: prongEl ? prongEl.value : "community",
      deliverableCode: null,
      preEts: preEtsEl ? preEtsEl.value === "yes" : false,
      status: main.querySelector("#la-status").value,
      partnerTypes: [],
      reportParagraph: "",
      pasteTarget: "",
      quarterKey: quarterKeyFor(date),
      assignee: settings.currentUser,
      source: "manual",
      notes: main.querySelector("#la-notes").value.trim(),
    }));
    ctx.announce("Activity logged.");
    main.querySelector("#log-form-wrap").removeAttribute("open");
    main.querySelector("#log-form").reset();
    await mount(main, ctx);
  });

  await renderList();
}
