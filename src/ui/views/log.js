// Activity Log (frontend-spec-v2.md section 7). The manual "Log an activity"
// form moved out to its own screen (activityForm.js, section 7.6); this view
// is list + filters only now.
import { PRONG_META, ACTIVITY_STATUS_LABELS } from "../constants.js";
import { PRONG_ICON, icons } from "../components/icons.js";
import { escapeHtml } from "../dom.js";
import { formatDisplayDate } from "../../store/dateUtil.js";
import { quarterKeyFor, formatQuarterKey } from "../../store/quarterUtil.js";
import { COPY } from "../copy.js";

function statusChipHTML(activity) {
  const cls = activity.status === "completed" ? "chip--status-completed" : "chip--status-planning";
  const label = ACTIVITY_STATUS_LABELS[activity.status] || activity.status;
  return `<span class="chip ${cls}">${escapeHtml(label)}</span>`;
}

function prongIconOnlyHTML(prong) {
  const label = PRONG_META[prong]?.label || prong;
  const iconFn = PRONG_ICON[prong];
  // v2 section 7.3: icon-only in the dense Log rows, but never color-alone:
  // the three prong glyphs are already shape-distinct, PLUS a visually-hidden
  // text span + title give it a real accessible name.
  return `<span class="prong-icon-only" title="${escapeHtml(label)}"><span class="visually-hidden">${escapeHtml(label)}</span>${iconFn ? iconFn() : ""}</span>`;
}

export async function mount(main, ctx) {
  const all = await ctx.store.listActivities();
  const quarters = [...new Set(all.map((a) => a.quarterKey))].sort().reverse();

  const state = { quarter: "all", prong: "all", preEts: "all", showArchived: false };

  main.innerHTML = `
    <h1>Log</h1>
    <p class="meta">This is a record of what happened. There is no report or summary here yet, just the history for later.</p>

    <div class="btn-row" style="margin-bottom: var(--sp-3)">
      <button class="btn btn--primary" id="log-activity-btn">${icons.plus()}${escapeHtml(COPY.logActivity)}</button>
    </div>

    <div class="filter-row" role="group" aria-label="Filter by quarter">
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
    <div class="field" style="display:flex; align-items:center; gap: var(--sp-2)">
      <input type="checkbox" id="show-archived-log" style="width:20px;height:20px;">
      <label for="show-archived-log" style="margin:0">Show archived</label>
    </div>

    <ul class="partner-list" id="log-list" style="list-style:none; padding:0; margin-top: var(--sp-3)"></ul>
  `;

  main.querySelector("#log-activity-btn").addEventListener("click", () => ctx.navigate("#/activity/new"));

  main.querySelectorAll("[data-f]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.f;
      state[key] = btn.dataset.v;
      main.querySelectorAll(`[data-f="${key}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderList();
    });
  });
  main.querySelector("#show-archived-log").addEventListener("change", (e) => {
    state.showArchived = e.target.checked;
    renderList();
  });

  async function renderList() {
    const filter = {};
    if (state.quarter !== "all") filter.quarterKey = state.quarter;
    if (state.prong !== "all") filter.prong = state.prong;
    if (state.preEts !== "all") filter.preEts = state.preEts === "yes";
    if (state.showArchived) filter.archived = true;
    const list = await ctx.store.listActivities(filter);
    const ul = main.querySelector("#log-list");
    if (list.length === 0) {
      ul.innerHTML = `<li class="meta" style="padding: var(--sp-4) 0">No activity logged yet for this filter.</li>`;
      return;
    }
    ul.innerHTML = list.map((a) => `
      <li class="log-row${a.archivedAt ? " log-row--archived" : ""}" data-activity-id="${a.id}">
        <div class="log-row__main">
          <div class="log-row__title">${escapeHtml(a.title)}</div>
          <div class="log-row__meta">
            <span>${escapeHtml(formatDisplayDate(a.date))}</span>
            ${prongIconOnlyHTML(a.prong)}
            ${a.preEts ? `<span class="chip chip--muted">Pre-ETS</span>` : ""}
            ${statusChipHTML(a)}
            ${a.archivedAt ? `<span class="chip chip--muted">Archived</span>` : ""}
          </div>
        </div>
        <button type="button" class="icon-btn" data-note-btn aria-label="Open note for ${escapeHtml(a.title)}">${icons.info()}</button>
      </li>`).join("");

    ul.querySelectorAll("[data-note-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = btn.closest("[data-activity-id]");
        ctx.navigate(`#/activity/${row.dataset.activityId}/note?return=log`);
      });
    });
  }

  await renderList();
}
