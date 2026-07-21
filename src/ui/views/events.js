// Events list (frontend-spec-v3.md section 6.1). Mirrors Partners: search +
// one Filter + one Sort (desktop only, section 5.4/9), a list of event rows
// (name, date, multi-prong dots, an "attending" count). Phone keeps a plain
// filter-chip row + select, matching the shipped v2.1 Partners/Log pattern
// exactly (section 8: new content, not a restyle of the existing controls
// language). Also exports mountListRail() for the desktop master-detail
// persistent list column (section 5.4), same pattern as partners.js.
import { COPY } from "../copy.js";
import { PRONG_META } from "../constants.js";
import { icons } from "../components/icons.js";
import { escapeHtml, isDesktopWidth } from "../dom.js";
import { formatDisplayDate, todayStr } from "../../store/dateUtil.js";
import { mountFilterSortPopup } from "../components/filterSortPopup.js";

function prongDotsHTML(prongs) {
  return prongs.map((p) => `<span class="evchip evchip--${p} evchip--dot" title="${escapeHtml(PRONG_META[p].label)}"><span class="visually-hidden">${escapeHtml(PRONG_META[p].label)}</span></span>`).join("");
}

function sortEvents(list, sortKey, direction) {
  const arr = [...list];
  arr.sort((a, b) => {
    let cmp;
    if (sortKey === "name") cmp = a.name.localeCompare(b.name);
    else cmp = a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : 0;
    return direction === "asc" ? cmp : -cmp;
  });
  return arr;
}

function rowHTML(e, activeId) {
  const today = todayStr();
  const stateLabel = e.eventDate <= today ? `Happened ${formatDisplayDate(e.eventDate)}` : formatDisplayDate(e.eventDate, { withWeekday: true });
  const attendingCount = (e.attendeePartnerIds?.length || 0) + (e.attendeeNames ? e.attendeeNames.split(",").filter((n) => n.trim()).length : 0);
  const isActive = e.id === activeId;
  return `
    <li class="partner-row-item">
      <a class="partner-row${isActive ? " partner-row--active" : ""}" href="#/events/${e.id}" ${isActive ? 'aria-current="page"' : ""}>
        <div class="partner-row__top">
          <span class="partner-row__name">${escapeHtml(e.name)}</span>
        </div>
        <div class="partner-row__meta">
          ${prongDotsHTML(e.prongs)}
          <span class="meta">${escapeHtml(stateLabel)}</span>
          ${attendingCount ? `<span class="meta">${attendingCount} attending</span>` : ""}
        </div>
      </a>
    </li>`;
}

export async function mount(main, ctx) {
  // v3: same fix, same reasoning as partners.js's mount() (see its comment):
  // the desktop list-rail already renders the full searchable/filterable
  // list, so a bare #/events at desktop width must not ALSO render this
  // function's phone markup a second time into the main content pane.
  if (isDesktopWidth()) {
    main.innerHTML = `
      <h1 class="visually-hidden">Events</h1>
      <div class="empty-state empty-state--centered">
        ${icons.calendar()}
        <h2>Select an event from the list</h2>
      </div>`;
    return;
  }

  const state = { search: "", prong: "all", showPast: true, sort: "eventDate", direction: "asc" };

  main.innerHTML = `
    <h1>Events</h1>
    <div class="btn-row" style="margin-bottom: var(--sp-3)">
      <button class="btn btn--primary" id="add-event-btn">${icons.plus()}${escapeHtml(COPY.addEvent)}</button>
    </div>
    <div class="field">
      <label for="event-search">Search</label>
      <input type="search" id="event-search" placeholder="Event name">
    </div>
    <div class="filter-row" role="group" aria-label="Filter by prong">
      ${["all", "community", "school", "employer"].map((p) => `
        <button class="chip-btn" data-filter="prong" data-value="${p}" aria-pressed="${state.prong === p}">
          ${p === "all" ? "All" : escapeHtml(PRONG_META[p].label)}
        </button>`).join("")}
    </div>
    <div class="field field--inline">
      <label for="event-sort-select">Sort</label>
      <select id="event-sort-select">
        <option value="eventDate">Date</option>
        <option value="name">Name</option>
      </select>
    </div>
    <div id="event-list-wrap"></div>
  `;

  main.querySelector("#add-event-btn").addEventListener("click", () => ctx.navigate("#/events/new"));
  const searchInput = main.querySelector("#event-search");
  searchInput.addEventListener("input", () => { state.search = searchInput.value; renderList(); });
  main.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.prong = btn.dataset.value;
      main.querySelectorAll('[data-filter="prong"]').forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderList();
    });
  });
  main.querySelector("#event-sort-select").addEventListener("change", (e) => { state.sort = e.target.value; renderList(); });

  async function renderList() {
    const filter = {};
    if (state.prong !== "all") filter.prong = state.prong;
    if (state.search.trim()) filter.search = state.search.trim();
    let list = await ctx.store.listEvents(filter);
    list = sortEvents(list, state.sort, state.direction);
    const wrap = main.querySelector("#event-list-wrap");
    if (list.length === 0) {
      wrap.innerHTML = `<div class="empty-state">${icons.calendar()}<h2>${escapeHtml(COPY.eventsEmptyTitle)}</h2></div>`;
      return;
    }
    wrap.innerHTML = `<ul class="partner-list">${list.map((e) => rowHTML(e)).join("")}</ul>`;
  }

  await renderList();
}

/**
 * v3 (frontend-spec-v3.md section 5.4): the desktop master-detail list
 * column. Populated by app.js's dispatch() whenever the active top-level
 * route is "events" AND the viewport is at desktop width; cleared otherwise.
 * Includes the condensed Filter + Sort popup (desktop-only per section 9).
 */
export async function mountListRail(root, ctx, activeId) {
  if (!isDesktopWidth()) { root.innerHTML = ""; return; }
  const state = { search: "", filters: { Prong: [] }, sort: "eventDate", direction: "asc" };

  root.innerHTML = `
    <div class="field"><input type="search" id="rail-event-search" placeholder="Search events" aria-label="Search events"></div>
    <div id="rail-event-fs"></div>
    <ul class="partner-list" id="rail-event-list"></ul>
  `;

  mountFilterSortPopup({
    root: root.querySelector("#rail-event-fs"),
    filterGroups: [{ group: "Prong", options: [{ value: "community", label: "Community" }, { value: "school", label: "School" }, { value: "employer", label: "Employer" }] }],
    sortOptions: [{ value: "eventDate", label: COPY.sortByDate }, { value: "name", label: "Name" }],
    defaultSort: "eventDate",
    onChange: (next) => {
      state.filters = next.filters;
      state.sort = next.sort;
      state.direction = next.direction;
      renderRailList();
    },
  });

  root.querySelector("#rail-event-search").addEventListener("input", (e) => { state.search = e.target.value; renderRailList(); });

  async function renderRailList() {
    let list = await ctx.store.listEvents(state.search.trim() ? { search: state.search.trim() } : {});
    const prongFilters = state.filters.Prong || [];
    if (prongFilters.length) list = list.filter((e) => e.prongs.some((p) => prongFilters.includes(p)));
    list = sortEvents(list, state.sort, state.direction);
    root.querySelector("#rail-event-list").innerHTML = list.map((e) => rowHTML(e, activeId)).join("") || `<li class="meta">No events match.</li>`;
  }
  await renderRailList();
}
