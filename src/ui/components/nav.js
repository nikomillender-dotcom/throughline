import { icons } from "./icons.js";
import { escapeHtml } from "../dom.js";
import { RAIL_NAV_ITEMS } from "../constants.js";

// v2 (section 1.1): center tab renamed "Quick capture" -> "Add", becomes a
// real <button> (not a link, section 1.2), and the right tab renamed
// "More" -> "Settings" with a new gear icon.
// v3 (frontend-spec-v3.md section 8): the bottom bar gains Events and
// renames Log to Archive (a presentation rename only, the route stays
// #/log; see log.js / the build report). Final phone bar:
// [ Today ] [ Partners ] [ Events ] [ Add ] [ Archive ] [ Settings ].
// R-A: the Add spring-up menu STAYS exactly as shipped on phone; it is
// untouched by this round.
const BEFORE_ADD = [
  { route: "today", href: "#/today", label: "Today", icon: icons.checkCircle },
  { route: "partners", href: "#/partners", label: "Partners", icon: icons.people },
  { route: "events", href: "#/events", label: "Events", icon: icons.calendar },
];
const AFTER_ADD = [
  { route: "log", href: "#/log", label: "Archive", icon: icons.checkedCard },
  { route: "settings", href: "#/settings", label: "Settings", icon: icons.gear },
];

function linkHTML(item, activeRoute) {
  const current = item.route === activeRoute;
  return `
    <a class="tab${current ? " tab--active" : ""}"
       href="${item.href}"
       ${current ? 'aria-current="page"' : ""}>
      <span class="tab__icon">${item.icon()}</span>
      <span class="tab__label">${item.label}</span>
    </a>`;
}

/**
 * Real <nav> with real links; current tab carries aria-current="page"
 * (section 4, v1). The Add tab is a real <button> (v2 section 1.2), never
 * navigates on its own, and toggles the shell-level Add pop-menu
 * (components/addMenu.js) via aria-haspopup="menu" (Frederick WATCH 15).
 * @param {string} activeRoute
 * @param {boolean} addMenuOpen current open state, so a re-render mid-open reflects it
 */
function renderTabbar(activeRoute, addMenuOpen) {
  const before = BEFORE_ADD.map((item) => linkHTML(item, activeRoute)).join("");
  const after = AFTER_ADD.map((item) => linkHTML(item, activeRoute)).join("");
  const addBtn = `
    <button type="button" id="add-tab-btn" class="tab tab--add"
      aria-haspopup="menu" aria-expanded="${addMenuOpen}" aria-controls="add-menu">
      <span class="tab__icon tab__icon--add${addMenuOpen ? " is-open" : ""}" id="add-tab-icon">${icons.plus()}</span>
      <span class="tab__label">Add</span>
    </button>`;
  return `<nav class="tabbar" aria-label="Main">${before}${addBtn}${after}</nav>`;
}

/**
 * v3 (frontend-spec-v3.md section 5.1): the desktop left rail. Wordmark,
 * the five page destinations (aria-current on the active one), the
 * contextual action button (5.2), and the account chip (username + live
 * sync dot, section 5.1). CSS shows this only at >=960px (base.css); it is
 * always in the DOM (display:none below that width), same pattern as the
 * mobile tab bar.
 *
 * v3 DESKTOP-STRETCH (ruling item 5): the flex spacer used to sit BETWEEN
 * the contextual button and the account chip, so only the account chip got
 * pushed to the bottom while the button sat right under the nav items.
 * Niko ruled the button itself belongs anchored at the rail's bottom too
 * (generously sized, present on every screen). Moving the SAME spacer div
 * to sit right after the nav items instead does exactly that: it now
 * absorbs all the leftover vertical space above BOTH the button and the
 * account chip, pinning that whole group to the bottom as one unit, the
 * flex-column equivalent of the "margin-top: auto" pattern Niko described,
 * built from a piece this file already had rather than a new rule (and it
 * degrades safely too: on the few routes with no contextual action at all,
 * the spacer alone still pins the account chip down exactly as before).
 *
 * @param {string} activeRoute
 * @param {{label:string, href:string}} contextualAction the per-page action (N3)
 * @param {{username:string}|null} account
 */
function renderRailNav(activeRoute, contextualAction, account) {
  const items = RAIL_NAV_ITEMS.map((item) => {
    const current = item.route === activeRoute;
    return `
      <a class="rail-nav__item${current ? " rail-nav__item--active" : ""}" href="${item.href}" ${current ? 'aria-current="page"' : ""}>
        ${escapeHtml(item.label)}
      </a>`;
  }).join("");

  const initial = account && account.username ? account.username.trim().charAt(0).toUpperCase() : "?";

  return `
    <nav class="rail-nav" aria-label="Main">
      <a class="rail-nav__wordmark" href="#/today">
        <svg width="20" height="20" viewBox="0 0 100 100" aria-hidden="true">
          <path d="M25,34 L75,34" stroke="#B67A00" stroke-width="10" stroke-linecap="round" fill="none"/>
          <path d="M25,66 L75,66" stroke="#6A4C93" stroke-width="10" stroke-linecap="round" fill="none"/>
          <path d="M50,28 L50,72" stroke="#C15F3C" stroke-width="10" stroke-linecap="round" fill="none"/>
          <path d="M25,50 L75,50" stroke="#1D6A8C" stroke-width="10" stroke-linecap="round" fill="none"/>
        </svg>
        Throughline
      </a>
      <div class="rail-nav__items">${items}</div>
      <div class="rail-nav__spacer"></div>
      ${contextualAction ? `
        <a class="btn btn--primary rail-nav__contextual" id="rail-contextual-btn" href="${contextualAction.href}">
          ${icons.plus()}<span id="rail-contextual-label">${escapeHtml(contextualAction.label)}</span>
        </a>` : ""}
      ${account ? `
        <a class="rail-nav__account" href="#/settings/account">
          <span class="rail-nav__avatar" aria-hidden="true">${escapeHtml(initial)}</span>
          <span class="rail-nav__who">
            <span class="rail-nav__username">${escapeHtml(account.username)}</span>
            <span class="rail-nav__sync"><span id="rail-sync-dot" class="sync-dot sync-dot--synced" aria-hidden="true"></span><span id="rail-sync-label" class="visually-hidden">Synced</span></span>
          </span>
        </a>` : ""}
    </nav>`;
}

/**
 * Renders BOTH the mobile tab bar and the desktop rail nav into #nav-wrap;
 * CSS shows exactly one per breakpoint (base.css). See nav.js file header
 * for why this is one function call from app.js rather than two separately
 * gated ones: it keeps the "always both in the DOM, CSS picks" invariant
 * impossible to accidentally violate from a call site.
 */
export function renderNav(activeRoute, opts = {}) {
  const { addMenuOpen = false, contextualAction = null, account = null } = opts;
  return renderTabbar(activeRoute, addMenuOpen) + renderRailNav(activeRoute, contextualAction, account);
}
