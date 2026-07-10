// Settings landing (frontend-spec-v2.md section 8.1): a menu, not a scroll.
// Each row links to its own page; H1 lives on that page, not here.
import { icons } from "../../components/icons.js";
import { escapeHtml } from "../../dom.js";

const ROWS = [
  { section: "backup", label: "Backup" },
  { section: "calendar", label: "Calendar" },
  { section: "name", label: "Name" },
  { section: "rhythm", label: "Follow-up rhythm" },
  { section: "support-ranks", label: "What are Support Ranks?" }, // v2.1 D1
  { section: "install", label: "Install" },
  { section: "data", label: "Data" },
  { section: "about", label: "About" },
];

export async function mount(main) {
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
