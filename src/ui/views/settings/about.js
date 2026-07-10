// Settings > About (frontend-spec-v2.md section 8.1): version + age line +
// disclaimer + never-student-data footer, moved from more.js UNCHANGED in
// behavior.
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";

export async function mount(main) {
  main.innerHTML = `
    ${backLinkHTML()}
    <h1>About</h1>
    <p class="meta">Throughline v2 (demo build)</p>
    <p class="meta">${escapeHtml(COPY.aboutAgeLine)}</p>
    <p class="meta">${escapeHtml(COPY.aboutDisclaimer)}</p>
    <p class="meta">${escapeHtml(COPY.neverStudentDataFooter)}</p>
  `;
}
