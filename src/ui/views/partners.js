// Partners list, person-first row flipped by v2.1 B3 (frontend-spec-v2.1.md
// section 5, per Niko's sketch "Partner entry.png"): NAME leads (serif,
// loudest), the prong icon + org drop to a muted meta line, the stage
// word/chip is REMOVED from the row (the rank badge now carries "where this
// relationship is"), and a circled, color-coded rank badge sits right-
// aligned and vertically centered. B1 adds "Log an interaction" to the row
// press-menu; B2 vertically centers the press button against the row.
import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, SORT_OPTIONS } from "../constants.js";
import { PRONG_ICON, icons } from "../components/icons.js";
import { rankBadgeHTML } from "../components/rankBadge.js";
import { escapeHtml, isDesktopWidth } from "../dom.js";
import { wirePressMenu } from "../components/pressMenu.js";
import { mountFilterSortPopup } from "../components/filterSortPopup.js";
import { formatDisplayDate, todayStr, isBefore, daysBetween } from "../../store/dateUtil.js";
import { computeSupportRank } from "../../store/supportRank.js";
import { RANK_ORDER } from "../../store/supportRank.js";

/**
 * v2 section 3.4: compute interaction counts + latest-interaction dates ONCE
 * from a single listActivities() call (never per-row), then sort in memory.
 */
function buildInteractionMaps(activities) {
  const countMap = new Map();
  const latestMap = new Map();
  for (const a of activities) {
    const ids = Array.isArray(a.contactIds) ? a.contactIds : [];
    for (const id of ids) {
      countMap.set(id, (countMap.get(id) || 0) + 1);
      const prevLatest = latestMap.get(id);
      if (!prevLatest || a.date > prevLatest) latestMap.set(id, a.date);
    }
  }
  return { countMap, latestMap };
}

/**
 * v2.1 (section 4/5): builds a contactId -> attachedActivities[] map from
 * the COMBINED visible + archived activity set ONCE per render, so
 * computeSupportRank (which needs archived activities too, Frederick WATCH
 * 13) never triggers a per-row store call.
 */
function buildActivitiesByContact(combinedActivities) {
  const map = new Map();
  for (const a of combinedActivities) {
    const ids = Array.isArray(a.contactIds) ? a.contactIds : [];
    for (const id of ids) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(a);
    }
  }
  return map;
}

function sortContacts(list, sortKey, countMap, latestMap) {
  const byOrg = (a, b) => a.org.localeCompare(b.org);
  const arr = [...list];
  switch (sortKey) {
    case "az":
    case "org":
      // v2 section 3.4: "By organization" is the same key as "A to Z" for v2;
      // a future distinct "by contact name" sort would branch here.
      return arr.sort(byOrg);
    case "event":
      return arr.sort((a, b) => {
        const at = a.eventTag || "";
        const bt = b.eventTag || "";
        if (!at && bt) return 1; // empty tags last
        if (at && !bt) return -1;
        if (at !== bt) return at.localeCompare(bt);
        return byOrg(a, b);
      });
    case "leastInteracted":
      return arr.sort((a, b) => (countMap.get(a.id) || 0) - (countMap.get(b.id) || 0) || byOrg(a, b));
    case "mostInteracted":
      return arr.sort((a, b) => (countMap.get(b.id) || 0) - (countMap.get(a.id) || 0) || byOrg(a, b));
    case "mostRecentInteraction":
      return arr.sort((a, b) => {
        const ad = latestMap.get(a.id) || "";
        const bd = latestMap.get(b.id) || "";
        if (ad !== bd) return ad < bd ? 1 : -1; // newest first
        return byOrg(a, b);
      });
    case "oldestConnection":
      return arr.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
    case "dueDate":
    default:
      return arr; // the adapter's default order (nextFollowUpDate ascending) is already correct
  }
}

export async function mount(main, ctx) {
  // v3 (frontend-spec-v3.md section 5.4): SELF-CAUGHT BUG, logged to the
  // build report. The desktop list-rail (mountListRail, below) already
  // shows the full searchable/filterable list in its own column; without
  // this early return, the bare #/partners route ALSO rendered this
  // function's full PHONE markup (a second "Add a partner" button, its own
  // search field, the chip filter rows, the sort/event selects, AND the
  // row list a second time) into the main content pane, caught visually in
  // final_shots.js's desktop screenshot pass. The phone code path below is
  // completely untouched (section 8); only a bare, unselected #/partners at
  // desktop width takes this branch instead. Deliberately NOT auto-
  // selecting the first partner (a real master-detail option): that would
  // make the router silently navigate on its own the moment you land on
  // the list, a surprising side effect for back/forward and deep links.
  // Framed instead as a calm prompt, matching how Slack/Gmail's own
  // master-detail panes handle "nothing selected yet."
  if (isDesktopWidth()) {
    main.innerHTML = `
      <h1 class="visually-hidden">Partners</h1>
      <div class="empty-state empty-state--centered">
        ${icons.people()}
        <h2>Select a partner from the list</h2>
      </div>`;
    return;
  }

  const state = {
    search: "",
    prong: "all",
    stage: "all",
    eventTag: "all",
    sort: "dueDate",
    showArchived: false,
  };

  // v2 section 3.5: the event filter's options are a stable set computed
  // once from the loaded active list, not re-derived as other filters change.
  const allActiveForEvents = await ctx.store.listContacts({ status: "active" });
  const eventOptions = [...new Set(allActiveForEvents.map((c) => c.eventTag).filter(Boolean))].sort();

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
    <div class="filter-row" role="group" aria-label="Filter by stage">
      ${["all", "new", "warming", "established", "dormant"].map((s) => `
        <button class="chip-btn" data-filter="stage" data-value="${s}" aria-pressed="${state.stage === s}">
          ${s === "all" ? "All stages" : escapeHtml(STAGE_LABELS[s])}
        </button>`).join("")}
    </div>

    <div class="filter-row filter-row--selects">
      <div class="field field--inline">
        <label for="sort-select">Sort</label>
        <select id="sort-select">
          ${SORT_OPTIONS.map((o) => `<option value="${o.value}">${escapeHtml(o.label)}</option>`).join("")}
        </select>
      </div>
      <div class="field field--inline">
        <label for="event-select">Event</label>
        <select id="event-select">
          <option value="all">All events</option>
          ${eventOptions.map((e) => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("")}
        </select>
      </div>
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
  main.querySelector("#sort-select").addEventListener("change", (e) => { state.sort = e.target.value; renderList(); });
  main.querySelector("#event-select").addEventListener("change", (e) => { state.eventTag = e.target.value; renderList(); });
  main.querySelector("#show-archived").addEventListener("change", (e) => {
    state.showArchived = e.target.checked;
    renderList();
  });

  async function renderList() {
    const filter = {};
    if (state.prong !== "all") filter.prong = state.prong;
    if (state.stage !== "all") filter.stage = state.stage;
    if (state.eventTag !== "all") filter.eventTag = state.eventTag;
    if (state.search.trim()) filter.search = state.search.trim();

    let active = await ctx.store.listContacts({ ...filter, status: "active" });
    const archived = state.showArchived ? await ctx.store.listContacts({ ...filter, status: "archived" }) : [];

    // v2 section 3.4: one listActivities() call, then sort in memory.
    const allActivities = await ctx.store.listActivities();
    const { countMap, latestMap } = buildInteractionMaps(allActivities);
    active = sortContacts(active, state.sort, countMap, latestMap);

    // v2.1 (section 4/5): rank needs archived activities too (accrual is a
    // relationship-history concept, not a Log-visibility one), and settings
    // for the cadence math. Both computed ONCE per render, not per row.
    const archivedActivities = await ctx.store.listActivities({ archived: true });
    const activitiesByContact = buildActivitiesByContact([...allActivities, ...archivedActivities]);
    const settingsNow = await ctx.store.getSettings();
    const today = todayStr();

    const wrap = main.querySelector("#partner-list-wrap");
    if (active.length === 0 && archived.length === 0) {
      const isFiltered = state.search || state.prong !== "all" || state.stage !== "all" || state.eventTag !== "all";
      wrap.innerHTML = `
        <div class="empty-state">
          ${icons.compass()}
          <h2>${escapeHtml(isFiltered ? COPY.noPartnersFilterMatch : COPY.partnersEmptyTitle)}</h2>
          ${isFiltered ? "" : `
            <div class="btn-row" style="justify-content:center; margin-top: var(--sp-3)">
              <button class="btn btn--primary" id="empty2-add">${escapeHtml(COPY.addPartner)}</button>
            </div>`}
        </div>`;
      const a = wrap.querySelector("#empty2-add");
      if (a) a.addEventListener("click", () => ctx.navigate("#/partners/new"));
      return;
    }

    wrap.innerHTML = `<ul class="partner-list">${[
      ...active.map((c) => rowHTML(c, false, activitiesByContact, settingsNow, today)),
      ...archived.map((c) => rowHTML(c, true, activitiesByContact, settingsNow, today)),
    ].join("")}</ul>`;

    wrap.querySelectorAll("[data-open]").forEach((row) => {
      row.addEventListener("click", () => ctx.navigate(`#/partners/${row.dataset.open}`));
    });
    wrap.querySelectorAll("[data-restore]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        ctx.navigate(`#/partners/${btn.dataset.restore}?restore=1`);
      });
    });

    // v2 section 3.2 / v2.1 B1: the row press-button (View / Edit / History /
    // Log an interaction), a sibling of the row's open-button so no
    // interactive element nests.
    wrap.querySelectorAll(".partner-row-item").forEach((li) => {
      const btn = li.querySelector(".press-btn");
      const menu = li.querySelector(".press-menu");
      if (!btn || !menu) return;
      const id = btn.dataset.id;
      wirePressMenu({
        button: btn,
        menu,
        onOpen: () => positionMenu(btn, menu),
      });
      menu.querySelectorAll("[data-press-action]").forEach((item) => {
        item.addEventListener("click", () => {
          const action = item.dataset.pressAction;
          if (action === "view") ctx.navigate(`#/partners/${id}`);
          else if (action === "edit") ctx.navigate(`#/partners/${id}/edit`);
          else if (action === "history") ctx.navigate(`#/partners/${id}?focus=history`);
          else if (action === "log") ctx.navigate(`#/interaction/new?contactId=${id}`);
        });
      });
    });
  }

  function positionMenu(button, menu) {
    const rect = button.getBoundingClientRect();
    const menuHeight = menu.scrollHeight || 160;
    const spaceBelow = window.innerHeight - rect.bottom;
    menu.classList.toggle("press-menu--up", spaceBelow < menuHeight + 16);
  }

  function rowHTML(c, archived, activitiesByContact, settingsNow, today) {
    const overdue = !archived && isBefore(c.nextFollowUpDate, today);
    const meta = PRONG_META[c.prong];
    const iconFn = PRONG_ICON[c.prong];
    const attached = activitiesByContact.get(c.id) || [];
    const { rank } = computeSupportRank(c, attached, settingsNow, today);

    // v2.1 B3: NAME leads; fallback to org when contactName is "" (org is
    // always present, never render an empty primary line). The meta line
    // shows the prong icon, and repeats org ONLY when the primary line did
    // not already use it as the fallback.
    const primaryName = c.contactName || c.org;
    const showOrgInMeta = Boolean(c.contactName);

    return `
      <li class="partner-row-item">
        <button class="partner-row${archived ? " partner-row--archived" : ""}" data-open="${c.id}">
          <div class="partner-row__top">
            <span class="partner-row__name">${escapeHtml(primaryName)}</span>
            ${rankBadgeHTML(rank)}
          </div>
          <div class="partner-row__meta">
            <span class="prong-icon-only" title="${escapeHtml(meta.label)}">
              <span class="visually-hidden">${escapeHtml(meta.label)}</span>
              ${iconFn()}
            </span>
            ${showOrgInMeta ? `<span class="meta">${escapeHtml(c.org)}</span>` : ""}
            ${archived
              ? `<span class="chip chip--muted">Archived: ${escapeHtml(c.archivedReason)}</span>`
              : `<span class="meta">${overdue ? `${daysBetween(c.nextFollowUpDate, today)}d overdue` : formatDisplayDate(c.nextFollowUpDate)}</span>`}
          </div>
        </button>
        <div class="row-press">
          <button type="button" class="press-btn" data-id="${c.id}"
            aria-haspopup="menu" aria-expanded="false" aria-controls="press-menu-${c.id}"
            aria-label="Actions for ${escapeHtml(c.org)}">
            ${icons.plus()}
          </button>
          <div class="press-menu" id="press-menu-${c.id}" role="menu" aria-orientation="vertical" hidden>
            <button type="button" role="menuitem" data-press-action="view">View</button>
            <button type="button" role="menuitem" data-press-action="edit">Edit</button>
            <button type="button" role="menuitem" data-press-action="history">History</button>
            <button type="button" role="menuitem" data-press-action="log">${escapeHtml(COPY.logInteraction)}</button>
          </div>
        </div>
        ${archived ? `<div class="btn-row" style="margin-top: var(--sp-1)"><button class="btn btn--tonal btn--small" data-restore="${c.id}">Restore</button></div>` : ""}
      </li>`;
  }

  await renderList();
}

// ============================================================================
// v3 (frontend-spec-v3.md section 5.4): the desktop master-detail list rail.
// A COMPLETELY SEPARATE render path from mount() above, on purpose: the
// phone screen above is untouched (section 8, "do not restyle the shipped
// v2.1 phone app"), and desktop gets the condensed ONE Filter + ONE Sort
// popup instead of the phone's chip-row + selects (Niko: the old app had
// too many filter buttons). Populated by app.js whenever the top-level
// route is "partners" at desktop width; cleared otherwise.
// ============================================================================

function railRowHTML(c, rank, activeId) {
  const isActive = c.id === activeId;
  return `
    <li class="listrow${isActive ? " listrow--on" : ""}">
      <a href="#/partners/${c.id}" ${isActive ? 'aria-current="page"' : ""} class="listrow__link">
        ${rankBadgeHTML(rank, { size: 24 })}
        <span class="listrow__text">
          <span class="listrow__name">${escapeHtml(c.contactName || c.org)}</span>
          <span class="meta">${escapeHtml(c.org)}</span>
        </span>
      </a>
    </li>`;
}

export async function mountListRail(root, ctx, activeId) {
  if (!isDesktopWidth()) { root.innerHTML = ""; return; }

  const [contacts, activities, archivedActivities, settingsNow] = await Promise.all([
    ctx.store.listContacts({ status: "active" }),
    ctx.store.listActivities(),
    ctx.store.listActivities({ archived: true }),
    ctx.store.getSettings(),
  ]);
  const activitiesByContact = buildActivitiesByContact([...activities, ...archivedActivities]);
  const today = todayStr();
  const withRanks = contacts.map((c) => ({
    contact: c,
    rank: computeSupportRank(c, activitiesByContact.get(c.id) || [], settingsNow, today).rank,
  }));
  const employers = [...new Set(contacts.map((c) => c.org).filter(Boolean))].sort();

  const state = { search: "", filters: { Rank: [], Date: [], "Place of employment": [] }, sort: "rank", direction: "desc" };

  root.innerHTML = `
    <div class="field"><input type="search" id="rail-partner-search" placeholder="Search partners" aria-label="Search partners"></div>
    <div id="rail-partner-fs"></div>
    <ul class="partner-list" id="rail-partner-list"></ul>
  `;

  mountFilterSortPopup({
    root: root.querySelector("#rail-partner-fs"),
    filterGroups: [
      { group: "Rank", options: RANK_ORDER.map((r) => ({ value: r, label: r })) },
      { group: "Date", options: [{ value: "overdue", label: "Overdue" }, { value: "today", label: "Due today" }, { value: "upcoming", label: "Upcoming" }] },
      { group: "Place of employment", options: employers.slice(0, 40).map((e) => ({ value: e, label: e })) },
    ],
    sortOptions: [
      { value: "rank", label: COPY.sortByRank },
      { value: "date", label: COPY.sortByDate },
      { value: "employer", label: COPY.sortByEmployer },
    ],
    defaultSort: "rank",
    onChange: (next) => {
      state.filters = next.filters;
      state.sort = next.sort;
      state.direction = next.direction;
      renderRailList();
    },
  });

  root.querySelector("#rail-partner-search").addEventListener("input", (e) => { state.search = e.target.value; renderRailList(); });

  function applyFilters(list) {
    let out = list;
    const q = state.search.trim().toLowerCase();
    if (q) out = out.filter(({ contact: c }) => c.org.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q));
    if (state.filters.Rank?.length) out = out.filter(({ rank }) => state.filters.Rank.includes(rank));
    if (state.filters["Place of employment"]?.length) out = out.filter(({ contact: c }) => state.filters["Place of employment"].includes(c.org));
    if (state.filters.Date?.length) {
      out = out.filter(({ contact: c }) => {
        if (!c.nextFollowUpDate) return false;
        const bucket = c.nextFollowUpDate < today ? "overdue" : c.nextFollowUpDate === today ? "today" : "upcoming";
        return state.filters.Date.includes(bucket);
      });
    }
    return out;
  }

  function applySort(list) {
    const arr = [...list];
    const dir = state.direction === "asc" ? 1 : -1;
    arr.sort((a, b) => {
      let cmp;
      if (state.sort === "rank") cmp = RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank);
      else if (state.sort === "employer") cmp = a.contact.org.localeCompare(b.contact.org);
      else cmp = (a.contact.nextFollowUpDate || "9999") < (b.contact.nextFollowUpDate || "9999") ? -1 : 1;
      return cmp * dir;
    });
    return arr;
  }

  function renderRailList() {
    const filtered = applySort(applyFilters(withRanks));
    root.querySelector("#rail-partner-list").innerHTML =
      filtered.map(({ contact, rank }) => railRowHTML(contact, rank, activeId)).join("") || `<li class="meta">No partners match.</li>`;
  }
  renderRailList();
}
