// The org autocomplete (F1, frontend-spec-v2.1.md section 10). Replaces the
// native <datalist> on the org field, which renders no suggestions on
// mobile Safari / Chrome-on-iOS (a well-known mobile datalist gap, root
// cause of Niko's phone-trial complaint). A small custom EDITABLE ARIA
// combobox (WAI-ARIA APG pattern) fed from the orgs already in the store.
// Free text always works; the list only ever SUGGESTS, never traps.
//
// W1 build notes (Frederick pre-flag), all closed here:
//  (a) input gets autocomplete="off" (+ autocapitalize="words",
//      spellcheck="false"), or the browser's native autofill dropdown
//      overlays and fights this listbox, the SAME mobile failure class that
//      killed <datalist>.
//  (b) iOS VoiceOver support for aria-activedescendant in comboboxes is
//      historically flaky, so the free-text fallback (Escape keeps typed
//      text, Tab accepts typed text) is LOAD-BEARING, not a convenience.
//  (c) the listbox has an accessible name, and the outside-click handler
//      never treats a click INSIDE the input/listbox as "outside" (that
//      would close the list on every keystroke, the pressMenu.js pitfall).
//
// No new DataStore method: orgs are derived from listContacts() by the
// caller (partnerForm.js) and handed in via getOrgs(). "Refresh on
// subscribe change events" (section 10) is already satisfied for free: this
// view remounts fresh (a new getOrgs() snapshot) on every app-level
// subscribe-triggered dispatch, the same mechanism every other screen relies on.
import { escapeHtml } from "../dom.js";
import { COPY } from "../copy.js";

let uidCounter = 0;
const MAX_SUGGESTIONS = 8;

/**
 * @param {object} opts
 * @param {HTMLInputElement} opts.input the existing free-text org input (1..120 chars)
 * @param {() => string[]} opts.getOrgs returns the RAW list of org strings
 *   across contacts (WITH duplicates, so frequency can be computed); called
 *   fresh on every open/filter, never cached across mounts.
 * @param {(msg: string) => void} [opts.announce] wired to the app's shared aria-live region
 * @returns {{ destroy: () => void }}
 */
export function mountOrgAutocomplete({ input, getOrgs, announce }) {
  const uid = `org-ac-${++uidCounter}`;
  const listboxId = `${uid}-listbox`;

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", listboxId);
  input.setAttribute("aria-autocomplete", "list");
  input.removeAttribute("aria-activedescendant");
  input.removeAttribute("list"); // retiring the old <datalist> wiring, if any
  // W1(a): native autofill fights the custom listbox exactly like <datalist>
  // failed on mobile.
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "words");
  input.setAttribute("spellcheck", "false");

  const wrap = document.createElement("div");
  wrap.className = "org-autocomplete";
  input.parentElement.insertBefore(wrap, input);
  wrap.appendChild(input);

  const listbox = document.createElement("ul");
  listbox.id = listboxId;
  listbox.className = "org-autocomplete__listbox";
  listbox.setAttribute("role", "listbox");
  listbox.setAttribute("aria-label", "Organization suggestions"); // W1(c)
  listbox.hidden = true;
  wrap.appendChild(listbox);

  let open = false;
  let activeIndex = -1;
  let currentOptions = [];

  function suggestionsFor(query) {
    const raw = getOrgs().filter(Boolean);
    const freq = new Map();
    for (const o of raw) freq.set(o, (freq.get(o) || 0) + 1);
    const distinct = [...new Set(raw)];
    const q = query.trim().toLowerCase();
    const matches = q ? distinct.filter((o) => o.toLowerCase().includes(q)) : distinct;
    // Prefix matches first, then substring (section 10), each bucket sorted
    // by frequency desc then alpha.
    const prefix = [];
    const substring = [];
    for (const o of matches) {
      (o.toLowerCase().startsWith(q) ? prefix : substring).push(o);
    }
    const byFreqThenAlpha = (a, b) => (freq.get(b) || 0) - (freq.get(a) || 0) || a.localeCompare(b);
    prefix.sort(byFreqThenAlpha);
    substring.sort(byFreqThenAlpha);
    return [...prefix, ...substring].slice(0, MAX_SUGGESTIONS);
  }

  function renderOptions() {
    if (currentOptions.length === 0) {
      listbox.innerHTML = `<li class="org-autocomplete__empty" role="presentation">${escapeHtml(COPY.orgNoMatches)}</li>`;
      return;
    }
    listbox.innerHTML = currentOptions
      .map((o, i) => `
        <li role="option" id="${uid}-opt-${i}" class="org-autocomplete__option${i === activeIndex ? " is-active" : ""}" aria-selected="${i === activeIndex}">${escapeHtml(o)}</li>`)
      .join("");
    listbox.querySelectorAll('[role="option"]').forEach((li, i) => {
      // mousedown (not click) fires BEFORE the input blurs, so a tap
      // accepts the option without a focus-order glitch (touch targets
      // >=44px tall via CSS, per section 10's touch contract).
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        selectOption(currentOptions[i]);
      });
    });
  }

  function setActiveIndex(i) {
    activeIndex = i;
    if (activeIndex >= 0 && currentOptions[activeIndex] != null) {
      input.setAttribute("aria-activedescendant", `${uid}-opt-${activeIndex}`);
    } else {
      input.removeAttribute("aria-activedescendant");
    }
    listbox.querySelectorAll('[role="option"]').forEach((li, i) => {
      const isActive = i === activeIndex;
      li.classList.toggle("is-active", isActive);
      li.setAttribute("aria-selected", String(isActive));
    });
  }

  function openList() {
    if (open) return;
    open = true;
    listbox.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function closeList() {
    if (!open) return;
    open = false;
    listbox.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeIndex = -1;
  }

  /** Typing reopens/filters (section 10). Never steals or overwrites the typed text. */
  function refresh() {
    currentOptions = suggestionsFor(input.value);
    activeIndex = -1;
    renderOptions();
    openList();
    if (announce) {
      announce(currentOptions.length ? COPY.orgMatchCount(currentOptions.length) : COPY.orgNoMatches);
    }
  }

  function selectOption(value) {
    input.value = value;
    closeList();
    input.focus();
  }

  input.addEventListener("input", refresh);

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        refresh();
        return;
      }
      if (currentOptions.length === 0) return;
      setActiveIndex((activeIndex + 1) % currentOptions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open || currentOptions.length === 0) return;
      setActiveIndex((activeIndex - 1 + currentOptions.length) % currentOptions.length);
    } else if (e.key === "Enter") {
      if (open && activeIndex >= 0 && currentOptions[activeIndex] != null) {
        e.preventDefault();
        selectOption(currentOptions[activeIndex]);
      }
      // No active option: Enter accepts the typed text as-is (native form
      // submit proceeds; W1(b) free-text fallback).
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        closeList(); // KEEPS the typed text (W1(b) load-bearing fallback)
      }
    } else if (e.key === "Tab") {
      // Tab closes and ACCEPTS the typed text: input.value is already the
      // typed text, so simply closing the list is the whole behavior.
      closeList();
    }
  });

  function onOutsideClick(e) {
    if (!open) return;
    if (wrap.contains(e.target)) return; // W1(c): never treat an in-wrap click as "outside"
    closeList();
  }
  document.addEventListener("click", onOutsideClick);

  return {
    destroy() {
      document.removeEventListener("click", onOutsideClick);
    },
  };
}
