// Settings landing (frontend-spec-v2.md section 8.1): a menu, not a scroll.
// Each row links to its own page; H1 lives on that page, not here.
// v3 (frontend-spec-v3.md section 3.4, 5.6): two new rows, Account & sync
// and Recovery PIN, added to the existing shipped-style list (phone) AND
// to the desktop two-pane section nav (mountListRail below).
import { icons } from "../../components/icons.js";
import { escapeHtml, isDesktopWidth } from "../../dom.js";

export const ROWS = [
  { section: "account", label: "Account & sync" }, // v3 NEW
  { section: "recovery-pin", label: "Recovery PIN" }, // v3 NEW
  { section: "rhythm", label: "Follow-up rhythm" },
  { section: "calendar", label: "Calendar & reminders" },
  { section: "data", label: "Data & privacy" },
  { section: "support-ranks", label: "What are Support Ranks?" }, // v2.1 D1
  { section: "backup", label: "Backup" },
  { section: "name", label: "Name" },
  { section: "install", label: "Install" },
  { section: "about", label: "About" },
];

export async function mount(main) {
  // v3: same fix, same reasoning as partners.js's mount(): the desktop
  // section-rail (mountListRail, below) already lists every settings
  // section, so a bare #/settings at desktop width must not ALSO render
  // this same list a second time into the main content pane.
  if (isDesktopWidth()) {
    main.innerHTML = `
      <h1 class="visually-hidden">Settings</h1>
      <div class="empty-state empty-state--centered">
        ${icons.gear()}
        <h2>Choose a section from the list</h2>
      </div>`;
    return;
  }

  main.innerHTML = `
    <h1>Settings</h1>
    <ul class="settings-list">
      ${ROWS.map((r) => `
        <li>
          <a class="settings-row" href="#/settings/${r.section}">
            <span>${escapeHtml(r.label)}</span>
            ${icons.chevronRight()}
          </a>
        </li>`).join("")}
    </ul>
  `;
}

/**
 * v3 (frontend-spec-v3.md section 5.6): the desktop two-pane Settings
 * section nav, persistent across every #/settings/* sub-route (the SAME
 * list-rail slot Partners/Events use for master-detail). Populated by
 * app.js whenever the top-level route is "settings" at desktop width.
 */
export async function mountListRail(root, ctx, activeSection) {
  if (!isDesktopWidth()) { root.innerHTML = ""; return; }
  root.innerHTML = `
    <p class="rail-section-heading">Settings</p>
    <ul class="rail-section-list">
      ${ROWS.map((r) => `
        <li>
          <a class="rail-section-list__item${r.section === activeSection ? " rail-section-list__item--active" : ""}"
             href="#/settings/${r.section}" ${r.section === activeSection ? 'aria-current="page"' : ""}>
            ${escapeHtml(r.label)}
          </a>
        </li>`).join("")}
    </ul>
  `;
}
