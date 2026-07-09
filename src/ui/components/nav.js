import { icons } from "./icons.js";

const ITEMS = [
  { route: "today", href: "#/today", label: "Today", icon: icons.checkCircle },
  { route: "partners", href: "#/partners", label: "Partners", icon: icons.people },
  { route: "capture", href: "#/capture", label: "Quick capture", icon: icons.plus, isCapture: true },
  { route: "log", href: "#/log", label: "Log", icon: icons.checkedCard },
  { route: "more", href: "#/more", label: "More", icon: icons.info },
];

/** Real <nav> with real links; current tab carries aria-current="page" (section 4). */
export function renderNav(activeRoute) {
  const links = ITEMS.map((item) => {
    const current = item.route === activeRoute;
    return `
      <a class="tab${item.isCapture ? " tab--capture" : ""}${current ? " tab--active" : ""}"
         href="${item.href}"
         ${current ? 'aria-current="page"' : ""}>
        <span class="tab__icon">${item.icon()}</span>
        <span class="tab__label">${item.label}</span>
      </a>`;
  }).join("");
  return `<nav class="tabbar" aria-label="Main">${links}</nav>`;
}
