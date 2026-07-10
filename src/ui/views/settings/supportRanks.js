// "What are Support Ranks?" explainer (D1, frontend-spec-v2.1.md section
// 11). Route #/settings/support-ranks, reached from the Settings menu and
// from the quiet (i) beside the rank bar on the character card. Plain
// language, calm, Niko's "nothing too loud." Real headings (not just bold
// lead-ins) for proper screen-reader navigation; the exact prose is
// unchanged from the spec's draft copy.
//
// The philosophy paragraph (silence within your rhythm costs nothing, the
// gentle non-cliff taper, per-partner clocks) is grounded in
// miriel-cadence-sources.md (grace keyed to each partner's own cadence; the
// conservative taper backed by Levin's dormant-ties value and Granovetter's
// weak-ties research, against aggressive decay). Cited here in code, never
// in the user-facing copy itself.
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";

export async function mount(main) {
  main.innerHTML = `
    ${backLinkHTML()}
    <h1>${escapeHtml(COPY.rankExplainerLinkLabel)}</h1>
    <p>${escapeHtml(COPY.rankExplainerIntro)}</p>

    <h2>${escapeHtml(COPY.rankExplainerUpHeading)}</h2>
    <p>${escapeHtml(COPY.rankExplainerUpBody)}</p>

    <h2>${escapeHtml(COPY.rankExplainerStartHeading)}</h2>
    <p>${escapeHtml(COPY.rankExplainerStartBody)}</p>

    <h2>${escapeHtml(COPY.rankExplainerEaseHeading)}</h2>
    <p>${escapeHtml(COPY.rankExplainerEaseBody)}</p>

    <h2>${escapeHtml(COPY.rankExplainerShortHeading)}</h2>
    <p>${escapeHtml(COPY.rankExplainerShortBody)}</p>
  `;
}
