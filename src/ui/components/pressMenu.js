// The shared ARIA menu-button pattern (frontend-spec-v2.md sections 1.3 and
// 3.2): the Add pop-menu, the partner-row press-button (View/Edit/History),
// and the character-card press-button (Edit/History) all wire through this
// one function so the a11y contract only needs to be gotten right once.
//
// Contract: on open, focus moves to the first menuitem; ArrowUp/ArrowDown
// move between items and WRAP; Escape closes and returns focus to the
// trigger button; Enter/Space activate (native <button> behavior handles
// this for free); focus is trapped in the menu while open; a click outside
// the menu and button closes it too (the "scrim" case for a full-screen
// reveal, or a plain click-away for a small anchored popover).

export function wirePressMenu({ button, menu, scrim, onOpen, onClose }) {
  let open = false;

  function items() {
    return Array.from(menu.querySelectorAll('[role="menuitem"]'));
  }

  function setOpen(next) {
    if (open === next) return;
    open = next;
    button.setAttribute("aria-expanded", String(open));
    menu.hidden = !open;
    if (scrim) scrim.hidden = !open;

    if (open) {
      document.addEventListener("keydown", onKeydown, true);
      document.addEventListener("click", onOutsideClick, true);
      onOpen && onOpen();
      const first = items()[0];
      if (first) first.focus();
    } else {
      document.removeEventListener("keydown", onKeydown, true);
      document.removeEventListener("click", onOutsideClick, true);
      onClose && onClose();
    }
  }

  function onKeydown(e) {
    if (!open) return;
    const list = items();
    if (list.length === 0) return;
    const idx = list.indexOf(document.activeElement);

    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.focus();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = list[(idx + 1) % list.length] ?? list[0];
      next.focus();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = list[(idx - 1 + list.length) % list.length] ?? list[list.length - 1];
      prev.focus();
      return;
    }
    if (e.key === "Tab") {
      // Trap focus inside the menu while it is open.
      e.preventDefault();
      const dir = e.shiftKey ? -1 : 1;
      const nextIdx = (idx + dir + list.length) % list.length;
      list[nextIdx].focus();
    }
  }

  function onOutsideClick(e) {
    if (menu.contains(e.target) || button.contains(e.target)) return;
    setOpen(false);
  }

  button.addEventListener("click", () => setOpen(!open));
  if (scrim) scrim.addEventListener("click", () => setOpen(false));
  menu.querySelectorAll('[role="menuitem"]').forEach((item) => {
    item.addEventListener("click", () => setOpen(false));
  });

  return {
    close: () => setOpen(false),
    open: () => setOpen(true),
    isOpen: () => open,
    destroy: () => {
      document.removeEventListener("keydown", onKeydown, true);
      document.removeEventListener("click", onOutsideClick, true);
    },
  };
}
