import { icons } from "./icons.js";

// v2 (section 1.1): center tab renamed "Quick capture" -> "Add", becomes a
// real <button> (not a link, section 1.2), and the right tab renamed
// "More" -> "Settings" with a new gear icon. Final bar:
// [ Today ] [ Partners ] [ Add ] [ Log ] [ Settings ].
const BEFORE_ADD = [
  { route: "today", href: "#/today", label: "Today", icon: icons.checkCircle },
  { route: "partners", href: "#/partners", label: "Partners", icon: icons.people },
];
const AFTER_ADD = [
  { route: "log", href: "#/log", label: "Log", icon: icons.checkedCard },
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
export function renderNav(activeRoute, addMenuOpen = false) {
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
