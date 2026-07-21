// The event create/edit form (frontend-spec-v3.md section 6, the core
// fields: name, when, prongs, who's included, who's attending, reminders,
// notes). Attachments and the post-event counts are late-binding, filled in
// AFTER the event exists, so they live on the card (eventCard.js), mirroring
// exactly how partnerForm.js/partnerCard.js split core-record-editing from
// card-level actions. Routes: #/events/new and #/events/:id/edit.
import { COPY } from "../copy.js";
import { PRONG_META, REMINDER_PRESETS, reminderPresetFor } from "../constants.js";
import { escapeHtml } from "../dom.js";
import { todayStr } from "../../store/dateUtil.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { emptyEventDraft, ValidationError } from "../../store/validators.js";
import { partnerLabel, partnerMatches } from "../partnerLabel.js";

export async function mount(main, ctx, params) {
  const idOrNew = params[0] || "new";
  const isNew = idOrNew === "new";

  const activeContacts = await ctx.store.listContacts({ status: "active" });
  let event = isNew ? emptyEventDraft({ eventDate: todayStr() }) : await ctx.store.getEvent(idOrNew);
  if (!event) {
    main.innerHTML = `<h1>Event not found</h1><p><a href="#/events">Back to Events</a></p>`;
    return;
  }

  const includedSelected = new Map(); // id -> label
  for (const id of event.includedPartnerIds) {
    const c = activeContacts.find((x) => x.id === id);
    if (c) includedSelected.set(id, partnerLabel(c));
  }
  const attendeeSelected = new Map();
  for (const id of event.attendeePartnerIds) {
    const c = activeContacts.find((x) => x.id === id);
    if (c) attendeeSelected.set(id, partnerLabel(c));
  }

  main.innerHTML = `
    <h1>${isNew ? escapeHtml(COPY.addEvent) : (escapeHtml(event.name) || "Edit event")}</h1>
    <form id="event-form" novalidate>
      <div class="field">
        <label for="ev-name">Event name</label>
        <input type="text" id="ev-name" maxlength="120" required value="${escapeHtml(event.name)}">
      </div>
      <div class="field">
        <label for="ev-date">Date</label>
        <input type="date" id="ev-date" value="${event.eventDate}" required>
      </div>
      <div class="field">
        <label for="ev-time">Time (optional)</label>
        <input type="time" id="ev-time" value="${event.eventTime || ""}">
      </div>

      <fieldset class="field">
        <legend>Prongs (choose 1 to 3, an event can span several)</legend>
        <div class="segmented">
          ${["community", "school", "employer"].map((p) => `
            <label><input type="checkbox" name="ev-prong" value="${p}" ${event.prongs.includes(p) ? "checked" : ""}> ${escapeHtml(PRONG_META[p].label)}</label>`).join("")}
        </div>
        <p class="field__error" id="ev-prong-error" role="alert" hidden>Choose at least one prong.</p>
      </fieldset>

      <fieldset class="field">
        <legend>${escapeHtml(COPY.eventWhosIncluded)} (organizations, optional)</legend>
        <input type="search" id="ev-included-search" placeholder="Search organizations">
        <div id="ev-included-chips" class="chip-picker__selected"></div>
        <ul id="ev-included-list" class="chip-picker__list"></ul>
      </fieldset>

      <fieldset class="field">
        <legend>${escapeHtml(COPY.eventWhosAttending)}</legend>
        <p class="field__help">Tracked partners:</p>
        <input type="search" id="ev-attendee-search" placeholder="Search partners">
        <div id="ev-attendee-chips" class="chip-picker__selected"></div>
        <ul id="ev-attendee-list" class="chip-picker__list"></ul>
        <div class="field" style="margin-top: var(--sp-3)">
          <label for="ev-attendee-names">Other attendees (freehand names, comma separated)</label>
          <textarea id="ev-attendee-names" maxlength="1000">${escapeHtml(event.attendeeNames)}</textarea>
          <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
          <p class="field__warning" id="ev-attendee-names-warning" hidden></p>
        </div>
      </fieldset>

      <div class="field">
        <label for="ev-reminders">${escapeHtml(COPY.eventReminders)}</label>
        <select id="ev-reminders">
          ${REMINDER_PRESETS.map((p) => `<option value="${p.value}" ${reminderPresetFor(event.reminderLeadsMinutes) === p.value ? "selected" : ""}>${escapeHtml(p.label)}</option>`).join("")}
        </select>
      </div>

      <div class="field">
        <label for="ev-notes">Notes</label>
        <textarea id="ev-notes" maxlength="1000">${escapeHtml(event.notes)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="ev-notes-warning" hidden></p>
      </div>

      <div class="btn-row">
        <button type="submit" class="btn btn--primary" id="ev-save-btn">${escapeHtml(COPY.save)}</button>
        <a class="btn btn--link" href="${isNew ? "#/events" : `#/events/${event.id}`}">Cancel</a>
      </div>
    </form>
  `;

  function wireChipPicker({ searchId, chipsId, listId, selectedMap, excludeIds = new Set() }) {
    const chipsWrap = main.querySelector(`#${chipsId}`);
    const listWrap = main.querySelector(`#${listId}`);
    const searchInput = main.querySelector(`#${searchId}`);

    function renderChips() {
      chipsWrap.innerHTML = [...selectedMap.entries()].map(([id, label]) => `
        <button type="button" class="chip chip--removable" data-remove="${id}">
          ${escapeHtml(label)} <span aria-hidden="true">&times;</span>
          <span class="visually-hidden">Remove ${escapeHtml(label)}</span>
        </button>`).join("");
      chipsWrap.querySelectorAll("[data-remove]").forEach((btn) => {
        btn.addEventListener("click", () => { selectedMap.delete(btn.dataset.remove); renderChips(); renderList(); });
      });
    }
    function renderList() {
      const q = searchInput.value.trim();
      const filtered = activeContacts.filter((c) => !selectedMap.has(c.id) && !excludeIds.has(c.id) && partnerMatches(c, q));
      listWrap.innerHTML = filtered.slice(0, 25).map((c) => `
        <li><label class="chip-picker__option">
          <input type="checkbox" data-add="${c.id}" data-label="${escapeHtml(partnerLabel(c))}">
          ${escapeHtml(partnerLabel(c))}
        </label></li>`).join("");
      listWrap.querySelectorAll("[data-add]").forEach((cb) => {
        cb.addEventListener("change", () => {
          if (cb.checked) { selectedMap.set(cb.dataset.add, cb.dataset.label); renderChips(); renderList(); }
        });
      });
    }
    searchInput.addEventListener("input", renderList);
    renderChips();
    renderList();
    return { renderList, renderChips };
  }

  wireChipPicker({ searchId: "ev-included-search", chipsId: "ev-included-chips", listId: "ev-included-list", selectedMap: includedSelected });
  wireChipPicker({ searchId: "ev-attendee-search", chipsId: "ev-attendee-chips", listId: "ev-attendee-list", selectedMap: attendeeSelected });

  function wirePII(fieldId, warningId) {
    const field = main.querySelector(`#${fieldId}`);
    const warning = main.querySelector(`#${warningId}`);
    field.addEventListener("blur", () => {
      const flagged = looksLikeStudentPII(field.value);
      warning.hidden = !flagged;
      warning.textContent = flagged ? COPY.piiSoftWarning : "";
    });
  }
  wirePII("ev-notes", "ev-notes-warning");
  wirePII("ev-attendee-names", "ev-attendee-names-warning");

  main.querySelector("#event-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const prongEls = Array.from(main.querySelectorAll('input[name="ev-prong"]:checked'));
    const prongs = prongEls.map((el) => el.value);
    if (prongs.length === 0) {
      main.querySelector("#ev-prong-error").hidden = false;
      prongEls[0]?.focus() || main.querySelector('input[name="ev-prong"]').focus();
      return;
    }
    const reminderValue = Number(main.querySelector("#ev-reminders").value);
    const preset = REMINDER_PRESETS.find((p) => p.value === reminderValue);

    const draft = {
      ...event,
      name: main.querySelector("#ev-name").value.trim(),
      eventDate: main.querySelector("#ev-date").value,
      eventTime: main.querySelector("#ev-time").value || null,
      prongs,
      includedPartnerIds: [...includedSelected.keys()],
      attendeePartnerIds: [...attendeeSelected.keys()],
      attendeeNames: main.querySelector("#ev-attendee-names").value.trim(),
      reminderLeadsMinutes: preset ? preset.minutes : event.reminderLeadsMinutes,
      notes: main.querySelector("#ev-notes").value.trim(),
    };

    try {
      const saved = await ctx.withLocalMutation(() => ctx.store.saveEvent(draft));
      ctx.announce(COPY.eventSaved);
      ctx.navigate(`#/events/${saved.id}`);
    } catch (err) {
      const msg = err instanceof ValidationError ? err.problems.join(" ") : "Could not save. Please try again.";
      ctx.announce(msg);
    }
  });

  main.querySelector("#ev-name").focus();
}
