// The condensed Filter + Sort popup (frontend-spec-v3.md section 5.4 + 9):
// desktop-only. ONE [Filter] button and ONE [Sort] button, each opening a
// small popup instead of a row of chips (Niko: the old app had too many
// filter buttons). Real menus: aria-haspopup="true" aria-expanded, focus
// into the popup on open, Escape closes and returns focus to the trigger,
// arrow-key navigation, options are native radios/checkboxes (never
// role="menuitem" fakes, these ARE form controls with real state).
import { escapeHtml } from "../dom.js";
import { COPY } from "../copy.js";

/**
 * @param {object} opts
 * @param {HTMLElement} opts.trigger the [Filter] or [Sort] button
 * @param {HTMLElement} opts.popup the popup container (starts hidden)
 */
function wirePopup({ trigger, popup }) {
  let open = false;

  function items() {
    return Array.from(popup.querySelectorAll('input, button:not([data-popup-close-only])'));
  }

  function setOpen(next) {
    if (open === next) return;
    open = next;
    trigger.setAttribute("aria-expanded", String(open));
    popup.hidden = !open;
    if (open) {
      document.addEventListener("keydown", onKeydown, true);
      document.addEventListener("click", onOutsideClick, true);
      const first = items()[0];
      if (first) first.focus();
    } else {
      document.removeEventListener("keydown", onKeydown, true);
      document.removeEventListener("click", onOutsideClick, true);
    }
  }

  function onKeydown(e) {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.focus();
      return;
    }
    const list = items();
    if (list.length === 0) return;
    const idx = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      (list[(idx + 1) % list.length] ?? list[0]).focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      (list[(idx - 1 + list.length) % list.length] ?? list[list.length - 1]).focus();
    }
  }

  function onOutsideClick(e) {
    if (popup.contains(e.target) || trigger.contains(e.target)) return;
    setOpen(false);
  }

  trigger.addEventListener("click", () => setOpen(!open));
  return { close: () => setOpen(false), isOpen: () => open };
}

/**
 * Mounts a Filter + Sort control pair into `root`. Returns { getFilter(),
 * getSort(), onChange(cb) } so the caller re-renders its list on change.
 *
 * @param {object} opts
 * @param {HTMLElement} opts.root
 * @param {{value:string,label:string}[]} opts.filterOptions rank/date/employer-style groups; each is { group, options: [{value,label}] }, multi-select
 * @param {{group: string, options: {value:string,label:string}[]}[]} opts.filterGroups
 * @param {{value:string,label:string}[]} opts.sortOptions
 * @param {string} opts.defaultSort
 */
export function mountFilterSortPopup({ root, filterGroups, sortOptions, defaultSort, onChange }) {
  const state = {
    filters: {}, // group -> Set of selected values
    sort: defaultSort,
    direction: "desc",
  };
  for (const g of filterGroups) state.filters[g.group] = new Set();

  root.innerHTML = `
    <div class="fs-popup-wrap">
      <button type="button" class="fbtn" id="filter-trigger" aria-haspopup="true" aria-expanded="false">
        ${escapeHtml(COPY.filterButton)} ${
          // A small count badge when anything is selected, text-based (never color-alone).
          ""}<span class="fbtn__car" aria-hidden="true">&#9660;</span>
      </button>
      <div class="fs-popup" id="filter-popup" hidden role="group" aria-label="${escapeHtml(COPY.filterButton)}">
        ${filterGroups.map((g) => `
          <div class="fs-popup__group">
            <p class="fs-popup__label">${escapeHtml(g.group)}</p>
            ${g.options.map((o) => `
              <label class="fs-popup__opt">
                <input type="checkbox" data-filter-group="${escapeHtml(g.group)}" value="${escapeHtml(o.value)}">
                ${escapeHtml(o.label)}
              </label>`).join("")}
          </div>`).join("")}
        <div class="btn-row fs-popup__actions">
          <button type="button" class="btn btn--tonal btn--small" id="filter-apply">${escapeHtml(COPY.filterApply)}</button>
          <button type="button" class="btn btn--ghost btn--small" id="filter-clear">${escapeHtml(COPY.filterClear)}</button>
        </div>
      </div>
    </div>
    <div class="fs-popup-wrap">
      <button type="button" class="fbtn" id="sort-trigger" aria-haspopup="true" aria-expanded="false">
        ${escapeHtml(COPY.sortButton)}<span class="fbtn__car" aria-hidden="true">&#9660;</span>
      </button>
      <div class="fs-popup" id="sort-popup" hidden role="group" aria-label="${escapeHtml(COPY.sortButton)}">
        <p class="fs-popup__label">${escapeHtml(COPY.sortButton)}</p>
        ${sortOptions.map((o, i) => `
          <label class="fs-popup__opt">
            <input type="radio" name="fs-sort-by" value="${escapeHtml(o.value)}" ${i === 0 ? "checked" : ""}>
            ${escapeHtml(o.label)}
          </label>`).join("")}
        <p class="fs-popup__label">Direction</p>
        <label class="fs-popup__opt"><input type="radio" name="fs-sort-dir" value="desc" checked> ${escapeHtml(COPY.sortDirectionDesc)}</label>
        <label class="fs-popup__opt"><input type="radio" name="fs-sort-dir" value="asc"> ${escapeHtml(COPY.sortDirectionAsc)}</label>
      </div>
    </div>
  `;

  const filterTrigger = root.querySelector("#filter-trigger");
  const filterPopup = root.querySelector("#filter-popup");
  const sortTrigger = root.querySelector("#sort-trigger");
  const sortPopup = root.querySelector("#sort-popup");

  const filterCtl = wirePopup({ trigger: filterTrigger, popup: filterPopup });
  const sortCtl = wirePopup({ trigger: sortTrigger, popup: sortPopup });

  root.querySelectorAll("[data-filter-group]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const set = state.filters[cb.dataset.filterGroup];
      if (cb.checked) set.add(cb.value);
      else set.delete(cb.value);
    });
  });
  root.querySelector("#filter-apply").addEventListener("click", () => {
    filterCtl.close();
    filterTrigger.focus();
    onChange(getState());
  });
  root.querySelector("#filter-clear").addEventListener("click", () => {
    for (const g of filterGroups) state.filters[g.group].clear();
    root.querySelectorAll("[data-filter-group]").forEach((cb) => { cb.checked = false; });
    onChange(getState());
  });
  root.querySelectorAll('input[name="fs-sort-by"]').forEach((r) => {
    r.addEventListener("change", () => { state.sort = r.value; onChange(getState()); });
  });
  root.querySelectorAll('input[name="fs-sort-dir"]').forEach((r) => {
    r.addEventListener("change", () => { state.direction = r.value; onChange(getState()); });
  });

  function getState() {
    const filters = {};
    for (const g of filterGroups) filters[g.group] = [...state.filters[g.group]];
    return { filters, sort: state.sort, direction: state.direction };
  }

  return { getState };
}
