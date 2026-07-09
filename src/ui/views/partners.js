import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, ASSIGNEE_LABELS } from "../constants.js";
import { PRONG_ICON, icons } from "../components/icons.js";
import { escapeHtml } from "../dom.js";
import { formatDisplayDate, todayStr, isBefore, daysBetween } from "../../store/dateUtil.js";

export async function mount(main, ctx) {
  const state = {
    search: "",
    prong: "all",
    owner: "all",
    stage: "all",
    showArchived: false,
  };

  main.innerHTML = `
    <h1>Partners</h1>
    <div class="btn-row" style="margin-bottom: var(--sp-3)">
      <button class="btn btn--primary" id="add-partner-btn">${icons.plus()}${escapeHtml(COPY.addPartner)}</button>
    </div>

    <div class="field">
      <label for="partner-search">Search</label>
      <input type="search" id="partner-search" placeholder="Organization or contact name">
    </div>

    <div class="filter-row" role="group" aria-label="Filter by prong">
      ${["all", "community", "school", "employer"].map((p) => `
        <button class="chip-btn" data-filter="prong" data-value="${p}" aria-pressed="${state.prong === p}">
          ${p === "all" ? "All" : escapeHtml(PRONG_META[p].label)}
        </button>`).join("")}
    </div>
    <div class="filter-row" role="group" aria-label="Filter by owner">
      ${["all", "niko", "lokeya"].map((o) => `
        <button class="chip-btn" data-filter="owner" data-value="${o}" aria-pressed="${state.owner === o}">
          ${o === "all" ? "All" : escapeHtml(ASSIGNEE_LABELS[o]) + "'s"}
        </button>`).join("")}
    </div>
    <div class="filter-row" role="group" aria-label="Filter by stage">
      ${["all", "new", "warming", "established", "dormant"].map((s) => `
        <button class="chip-btn" data-filter="stage" data-value="${s}" aria-pressed="${state.stage === s}">
          ${s === "all" ? "All stages" : escapeHtml(STAGE_LABELS[s])}
        </button>`).join("")}
    </div>
    <div class="field" style="display:flex; align-items:center; gap: var(--sp-2)">
      <input type="checkbox" id="show-archived" style="width:20px;height:20px;">
      <label for="show-archived" style="margin:0">Show archived</label>
    </div>

    <div id="partner-list-wrap"></div>
  `;

  main.querySelector("#add-partner-btn").addEventListener("click", () => ctx.navigate("#/partners/new"));
  const searchInput = main.querySelector("#partner-search");
  searchInput.addEventListener("input", () => { state.search = searchInput.value; renderList(); });

  main.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.filter;
      state[key] = btn.dataset.value;
      main.querySelectorAll(`[data-filter="${key}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderList();
    });
  });
  main.querySelector("#show-archived").addEventListener("change", (e) => {
    state.showArchived = e.target.checked;
    renderList();
  });

  async function renderList() {
    const filter = {};
    if (state.prong !== "all") filter.prong = state.prong;
    if (state.owner !== "all") filter.assignee = state.owner;
    if (state.stage !== "all") filter.stage = state.stage;
    if (state.search.trim()) filter.search = state.search.trim();

    const active = await ctx.store.listContacts({ ...filter, status: "active" });
    const archived = state.showArchived ? await ctx.store.listContacts({ ...filter, status: "archived" }) : [];

    const wrap = main.querySelector("#partner-list-wrap");
    if (active.length === 0 && archived.length === 0) {
      const isFiltered = state.search || state.prong !== "all" || state.owner !== "all" || state.stage !== "all";
      wrap.innerHTML = `
        <div class="empty-state">
          ${icons.compass()}
          <h2>${escapeHtml(isFiltered ? COPY.noPartnersFilterMatch : COPY.partnersEmptyTitle)}</h2>
          ${isFiltered ? "" : `
            <div class="btn-row" style="justify-content:center; margin-top: var(--sp-3)">
              <button class="btn btn--primary" id="empty2-add">${escapeHtml(COPY.addPartner)}</button>
              <button class="btn btn--tonal" id="empty2-capture">${escapeHtml(COPY.quickCapture)}</button>
            </div>`}
        </div>`;
      const a = wrap.querySelector("#empty2-add");
      if (a) a.addEventListener("click", () => ctx.navigate("#/partners/new"));
      const c = wrap.querySelector("#empty2-capture");
      if (c) c.addEventListener("click", () => ctx.navigate("#/capture"));
      return;
    }

    wrap.innerHTML = `<ul class="partner-list">${[...active.map((c) => rowHTML(c, false)), ...archived.map((c) => rowHTML(c, true))].join("")}</ul>`;
    wrap.querySelectorAll("[data-open]").forEach((row) => {
      row.addEventListener("click", () => ctx.navigate(`#/partners/${row.dataset.open}`));
    });
    wrap.querySelectorAll("[data-restore]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        ctx.navigate(`#/partners/${btn.dataset.restore}?restore=1`);
      });
    });
  }

  function rowHTML(c, archived) {
    const today = todayStr();
    const overdue = !archived && isBefore(c.nextFollowUpDate, today);
    const meta = PRONG_META[c.prong];
    const iconFn = PRONG_ICON[c.prong];
    return `
      <li>
        <button class="partner-row${archived ? " partner-row--archived" : ""}" data-open="${c.id}">
          <div class="partner-row__top">
            <span class="partner-row__org">${escapeHtml(c.org)}</span>
            ${archived ? "" : `<span class="meta">${overdue ? `${daysBetween(c.nextFollowUpDate, today)}d overdue` : formatDisplayDate(c.nextFollowUpDate)}</span>`}
          </div>
          <div class="partner-row__meta">
            <span class="chip chip--prong-${c.prong}">${iconFn()}${escapeHtml(meta.label)}</span>
            <span>${escapeHtml(STAGE_LABELS[c.stage])}</span>
            ${c.contactName ? `<span>${escapeHtml(c.contactName)}</span>` : ""}
            <span>${escapeHtml(ASSIGNEE_LABELS[c.assignee][0])}</span>
            ${archived ? `<span class="chip chip--muted">Archived: ${escapeHtml(c.archivedReason)}</span>` : ""}
          </div>
        </button>
        ${archived ? `<div class="btn-row" style="margin-top: var(--sp-1)"><button class="btn btn--tonal btn--small" data-restore="${c.id}">Restore</button></div>` : ""}
      </li>`;
  }

  await renderList();
}
