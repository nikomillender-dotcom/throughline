// Single-color inline SVG line icons. Every icon is decorative (aria-hidden)
// because color/prong/status information is ALWAYS paired with a visible text
// label elsewhere in the markup (WCAG SC 1.4.1, frontend-spec.md section 3.2).
// No emoji anywhere, per the anti-slop directives (section 3.1).

function svg(inner, viewBox = "0 0 24 24") {
  return `<svg class="icon" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
}

export const icons = {
  clock: () => svg(`<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>`),
  checkCircle: () => svg(`<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.3l2.6 2.6 5-5.4"/>`),
  mail: () => svg(`<rect x="3.5" y="5.5" width="17" height="13" rx="1.5"/><path d="M4 6.5l8 6.5 8-6.5"/>`),
  phone: () => svg(`<path d="M5.5 4h3l1.4 4.3-2 1.6a12.6 12.6 0 0 0 5.7 5.7l1.6-2 4.3 1.4v3a1.5 1.5 0 0 1-1.6 1.5A16 16 0 0 1 4 5.6 1.5 1.5 0 0 1 5.5 4z"/>`),
  copy: () => svg(`<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M6 15.5h-1a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v1"/>`),
  compass: () => svg(`<circle cx="12" cy="12" r="9"/><path d="M15.2 8.8l-2 4.4-4.4 2 2-4.4 4.4-2z"/>`, "0 0 24 24"),
  thread: () => svg(`<path d="M4 6c4 0 3 5 6 5s2-5 6-5 4 5 0 5-3-5-6-5-2 5-6 5 4 5 8 5"/>`),
  checkedCard: () => svg(`<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 11.5l2.5 2.5L16 8.5"/>`),
  people: () => svg(`<circle cx="8.5" cy="8.5" r="2.6"/><circle cx="16" cy="9.5" r="2.1"/><path d="M3.5 19c0-3 2.3-5 5-5s5 2 5 5"/><path d="M13.5 19c.3-2.2 1.9-3.8 3.9-3.8s3.7 1.4 3.9 3.4"/>`),
  building: () => svg(`<rect x="5" y="4" width="14" height="16" rx="1"/><path d="M8.5 8h1M14.5 8h1M8.5 12h1M14.5 12h1M8.5 16h1M14.5 16h1"/>`),
  briefcase: () => svg(`<rect x="3.5" y="8" width="17" height="11" rx="1.5"/><path d="M8.5 8V6a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 6v2"/><path d="M3.5 12.5h17"/>`),
  chevronRight: () => svg(`<path d="M9 5l7 7-7 7"/>`),
  plus: () => svg(`<path d="M12 5v14M5 12h14"/>`),
  share: () => svg(`<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><rect x="4.5" y="10.5" width="15" height="10" rx="2"/>`),
  search: () => svg(`<circle cx="11" cy="11" r="7"/><path d="M20 20l-4.3-4.3"/>`),
  x: () => svg(`<path d="M6 6l12 12M18 6L6 18"/>`),
  info: () => svg(`<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.7v.1"/>`),
  // v2 NEW (section 1.1): the Settings tab, replacing "info".
  gear: () => svg(`<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.4M12 18.1v2.4M20.5 12h-2.4M5.9 12H3.5M17.7 6.3l-1.7 1.7M8 16l-1.7 1.7M17.7 17.7L16 16M8 8L6.3 6.3"/>`),
  chevronDown: () => svg(`<path d="M5 9l7 7 7-7"/>`),
  // v3 NEW icons (frontend-spec-v3.md): Events, attachments, the PIN vault
  // download action, and the sync chip.
  calendar: () => svg(`<rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17"/>`),
  paperclip: () => svg(`<path d="M7 12.5l6.5-6.5a3.2 3.2 0 0 1 4.5 4.5l-8 8a5 5 0 0 1-7-7l7.5-7.5"/>`),
  download: () => svg(`<path d="M12 3.5v11M8 11l4 4 4-4"/><path d="M4.5 17.5v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2"/>`),
  refresh: () => svg(`<path d="M19 12a7 7 0 1 1-2-4.9"/><path d="M19 4v4h-4"/>`),
  lock: () => svg(`<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>`),
};

export const PRONG_ICON = {
  community: icons.people,
  school: icons.building,
  employer: icons.briefcase,
};
