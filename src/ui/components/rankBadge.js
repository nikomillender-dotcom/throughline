// The color-coded rank badge (B3, frontend-spec-v2.1.md section 5.1). A
// small OUTLINED circle (ring + colored letter on the surface it sits on),
// never a filled chip: the ring only needs to clear 3:1 as a UI-component
// boundary (1.4.11), the letter is colored text that must clear 4.5:1
// (1.4.3). The FINALIZED ring/ink tokens live in tokens.css
// (--rank-{x}-ring / --rank-{x}-ink), computed against the shipped paper
// surface by Frederick's S1 pass.
//
// The letter is ALWAYS present and is the sole information carrier (WCAG
// 1.4.1, never color-alone); color is redundant reinforcement only. One
// component so the partner row, the character card, and any future surface
// render an IDENTICAL badge (section 5.1's explicit instruction).
import { escapeHtml } from "../dom.js";

/**
 * @param {string} rank one of E, D, C, B, A, S
 * @param {{size?: number}} [opts]
 * @returns {string} HTML for the badge
 */
export function rankBadgeHTML(rank, opts = {}) {
  const size = opts.size || 28;
  const cls = `rank-badge rank-badge--${String(rank).toLowerCase()}`;
  // role="img" + aria-label mirrors the existing rank-bar pattern in this
  // codebase (partnerCard.js's rankBarHTML): the visible glyph is the
  // "image content", the aria-label is the controlled accessible name, so
  // AT never double-reads the bare letter.
  return `<span class="${cls}" style="--rank-badge-size:${size}px" role="img" aria-label="${escapeHtml(`Support rank ${rank}`)}">${escapeHtml(rank)}</span>`;
}
