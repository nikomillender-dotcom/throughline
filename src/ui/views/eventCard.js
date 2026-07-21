// The event card (frontend-spec-v3.md section 6.2), route #/events/:id. A
// one-stop card like the partner card: prong chips, who's included/
// attending (with the R-B "make a partner" affordance), reminders,
// attachments (flyers), notes, the post-event counts (R-C, quiet before the
// event, prominent after), and linked interactions.
import { COPY } from "../copy.js";
import { PRONG_META } from "../constants.js";
import { icons } from "../components/icons.js";
import { escapeHtml } from "../dom.js";
import { confirmDialog } from "../components/confirmDialog.js";
import { wirePressMenu } from "../components/pressMenu.js";
import { formatDisplayDate, todayStr } from "../../store/dateUtil.js";
import { suggestedNextDate } from "../../store/cadence.js";
import { emptyContactDraft, ValidationError, EVENT_ATTACHMENT_MAX_BYTES } from "../../store/validators.js";
import { partnerLabel } from "../partnerLabel.js";

function prongChipHTML(prong) {
  const meta = PRONG_META[prong];
  return `<span class="evchip evchip--${prong}">${escapeHtml(meta.label)}</span>`;
}

function fileIcon(mimeType) {
  return mimeType === "application/pdf" ? "PDF" : "Image";
}

export async function mount(main, ctx, params, opts = {}) {
  const id = params[0];
  const event = await ctx.store.getEvent(id);
  if (!event) {
    main.innerHTML = `<h1>Event not found</h1><p><a href="#/events">Back to Events</a></p>`;
    return;
  }

  const today = todayStr();
  const isPast = event.eventDate <= today;

  const [allActiveContacts, allArchivedContacts, allActivities, attachments] = await Promise.all([
    ctx.store.listContacts({ status: "active" }),
    ctx.store.listContacts({ status: "archived" }),
    ctx.store.listActivities(),
    ctx.store.listEventAttachments(event.id),
  ]);
  const allContacts = [...allActiveContacts, ...allArchivedContacts];
  const contactById = new Map(allContacts.map((c) => [c.id, c]));
  const linkedInteractions = allActivities.filter((a) => a.eventTag && a.eventTag === event.name);
  const attendeeFreehandNames = event.attendeeNames ? event.attendeeNames.split(",").map((n) => n.trim()).filter(Boolean) : [];

  const whenLine = event.eventTime
    ? `${formatDisplayDate(event.eventDate, { withWeekday: true })}, ${event.eventTime}`
    : formatDisplayDate(event.eventDate, { withWeekday: true });
  const stateChip = isPast
    ? `<span class="pill pill--sync">${escapeHtml(COPY.eventHappened(formatDisplayDate(event.eventDate)))}</span>`
    : `<span class="pill pill--plan">${escapeHtml(COPY.eventPlanned)}</span>`;

  main.innerHTML = `
    <div class="card-header">
      <div>
        <h1>${escapeHtml(event.name)}</h1>
        <p class="meta">${escapeHtml(whenLine)} ${stateChip}</p>
      </div>
      <div class="row-press">
        <button type="button" class="press-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="ev-press-menu" aria-label="Actions for ${escapeHtml(event.name)}">
          ${icons.plus()}
        </button>
        <div class="press-menu" id="ev-press-menu" role="menu" aria-orientation="vertical" hidden>
          <button type="button" role="menuitem" data-press-action="edit">Edit</button>
          <button type="button" role="menuitem" data-press-action="delete">Delete</button>
        </div>
      </div>
    </div>

    <div class="ev-prongs">
      ${event.prongs.map(prongChipHTML).join(" ")}
    </div>

    <dl class="card-info" id="ev-info-rows">
      <div class="card-info__row"><dt>${escapeHtml(COPY.eventWhosIncluded)}</dt><dd id="ev-included-dd"></dd></div>
      <div class="card-info__row"><dt>${escapeHtml(COPY.eventWhosAttending)}</dt><dd id="ev-attending-dd"></dd></div>
      <div class="card-info__row"><dt>${escapeHtml(COPY.eventReminders)}</dt><dd>${event.reminderLeadsMinutes.length ? escapeHtml(COPY.eventRemindersCount(event.reminderLeadsMinutes.length)) : escapeHtml(COPY.eventRemindersNone)}</dd></div>
      ${event.notes ? `<div class="card-info__row"><dt>Notes</dt><dd>${escapeHtml(event.notes)}</dd></div>` : ""}
    </dl>

    ${isPast ? `<div id="ev-post-event-wrap"></div>` : ""}

    <section aria-labelledby="ev-attachments-heading">
      <h2 id="ev-attachments-heading" tabindex="-1">${escapeHtml(COPY.eventAttachments)}</h2>
      <p class="field__help">${escapeHtml(COPY.eventAttachmentPiiHelper)}</p>
      <ul class="ev-attachment-list" id="ev-attachment-list"></ul>
      <div class="field">
        <label for="ev-attachment-input" class="btn btn--tonal">${icons.paperclip()}${escapeHtml(COPY.eventAddFlyer)}</label>
        <input type="file" id="ev-attachment-input" class="visually-hidden" accept="application/pdf,image/jpeg,image/png,image/webp">
        <p class="field__error" id="ev-attachment-error" role="alert" hidden></p>
      </div>
    </section>

    <div class="colhead">
      <h2 id="ev-history-heading" tabindex="-1">${escapeHtml(COPY.eventLinkedInteractions)}</h2>
      <a class="btn btn--primary" href="#/interaction/new?eventTag=${encodeURIComponent(event.name)}">${escapeHtml(COPY.eventLogInteractionHere)}</a>
    </div>
    ${linkedInteractions.length === 0
      ? `<p class="meta">${escapeHtml(COPY.eventNoInteractionsYet)}</p>`
      : `<ul class="history-list">${linkedInteractions.map((a) => `
          <li class="history-row">
            <div class="history-row__main">
              <p class="history-row__title">${escapeHtml(a.title)}</p>
              <p class="history-row__meta"><span class="meta">${escapeHtml(formatDisplayDate(a.date))}</span></p>
            </div>
          </li>`).join("")}</ul>`}
  `;

  // ---- Who's included ----
  const includedDD = main.querySelector("#ev-included-dd");
  if (event.includedPartnerIds.length === 0) {
    main.querySelector('.card-info__row:has(#ev-included-dd)')?.remove();
  } else {
    includedDD.innerHTML = event.includedPartnerIds.map((pid) => {
      const c = contactById.get(pid);
      return c ? `<a href="#/partners/${pid}">${escapeHtml(partnerLabel(c))}</a>` : "";
    }).join(", ");
  }

  // ---- Who's attending (partner links + freehand names with make-a-partner) ----
  const attendingDD = main.querySelector("#ev-attending-dd");
  const partnerChips = event.attendeePartnerIds.map((pid) => {
    const c = contactById.get(pid);
    return c ? `<a href="#/partners/${pid}">${escapeHtml(partnerLabel(c))}</a>` : "";
  }).filter(Boolean);
  const freehandChips = attendeeFreehandNames.map((name) => `
    <span class="ev-attendee-freehand">
      ${escapeHtml(name)}
      <button type="button" class="btn btn--link btn--small" data-make-partner="${escapeHtml(name)}">${escapeHtml(COPY.eventMakeAPartner)}</button>
    </span>`);
  const allAttendeeParts = [...partnerChips, ...freehandChips];
  attendingDD.innerHTML = allAttendeeParts.length ? allAttendeeParts.join(", ") : `<span class="meta">None yet</span>`;

  main.querySelectorAll("[data-make-partner]").forEach((btn) => {
    btn.addEventListener("click", () => showMakePartnerPanel(btn.dataset.makePartner));
  });

  function showMakePartnerPanel(attendeeName) {
    if (main.querySelector("#make-partner-panel")) return;
    const panel = document.createElement("div");
    panel.id = "make-partner-panel";
    panel.className = "card";
    const settingsPromise = ctx.store.getSettings();
    panel.innerHTML = `
      <h3>Make ${escapeHtml(attendeeName)} a partner</h3>
      <div class="field">
        <label for="mp-org">Organization</label>
        <input type="text" id="mp-org" maxlength="120" required>
      </div>
      <fieldset class="field">
        <legend>Prong</legend>
        <div class="segmented segmented--small">
          ${["community", "school", "employer"].map((p) => `
            <label><input type="radio" name="mp-prong" value="${p}" ${event.prongs[0] === p ? "checked" : ""}> ${escapeHtml(PRONG_META[p].label)}</label>`).join("")}
        </div>
      </fieldset>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="mp-save">Save</button>
        <button type="button" class="btn btn--link" id="mp-cancel">Cancel</button>
      </div>
    `;
    main.appendChild(panel);
    panel.querySelector("#mp-cancel").addEventListener("click", () => panel.remove());
    panel.querySelector("#mp-save").addEventListener("click", async () => {
      const org = panel.querySelector("#mp-org").value.trim();
      if (!org) { panel.querySelector("#mp-org").focus(); return; }
      const prongEl = panel.querySelector('input[name="mp-prong"]:checked');
      const settingsNow = await settingsPromise;
      const draft = emptyContactDraft({
        org,
        contactName: attendeeName,
        prong: prongEl ? prongEl.value : "community",
        eventTag: event.name,
      });
      draft.nextFollowUpDate = suggestedNextDate(draft, settingsNow.cadenceDefaults);
      try {
        await ctx.withLocalMutation(() => ctx.store.makeAttendeeAPartner(event.id, attendeeName, draft));
        ctx.announce(`${org} added as a partner.`);
        await mount(main, ctx, [event.id]);
      } catch (err) {
        const msg = err instanceof ValidationError ? err.problems.join(" ") : "Could not save. Please try again.";
        ctx.announce(msg);
      }
    });
    panel.querySelector("#mp-org").focus();
  }

  // ---- Post-event counts (R-C) ----
  if (isPast) {
    const wrap = main.querySelector("#ev-post-event-wrap");
    wrap.innerHTML = `
      <section class="ev-postevent" aria-labelledby="ev-postevent-heading">
        <h2 id="ev-postevent-heading" class="visually-hidden">Post-event counts</h2>
        <p>${escapeHtml(COPY.eventPostEventIntro)}</p>
        <div class="ev-postevent__fields">
          <div class="field">
            <label for="ev-attended-count">${escapeHtml(COPY.eventAttendedLabel)}</label>
            <input type="number" id="ev-attended-count" min="0" inputmode="numeric" value="${event.attendedCount ?? ""}">
          </div>
          <div class="field">
            <label for="ev-young-adult-count">${escapeHtml(COPY.eventYoungAdultLabel)}</label>
            <input type="number" id="ev-young-adult-count" min="0" inputmode="numeric" value="${event.youngAdultCount ?? ""}">
          </div>
        </div>
        <p class="field__warning" id="ev-count-warning" role="alert" hidden>${escapeHtml(COPY.eventCountMismatch)}</p>
        <button type="button" class="btn btn--tonal" id="ev-save-counts">Save counts</button>
      </section>
    `;
    const attendedInput = wrap.querySelector("#ev-attended-count");
    const youngAdultInput = wrap.querySelector("#ev-young-adult-count");
    const warning = wrap.querySelector("#ev-count-warning");

    function checkMismatch() {
      const a = attendedInput.value === "" ? null : Number(attendedInput.value);
      const y = youngAdultInput.value === "" ? null : Number(youngAdultInput.value);
      const mismatch = a != null && y != null && y > a;
      warning.hidden = !mismatch;
      return !mismatch;
    }
    attendedInput.addEventListener("input", checkMismatch);
    youngAdultInput.addEventListener("input", checkMismatch);

    wrap.querySelector("#ev-save-counts").addEventListener("click", async () => {
      if (!checkMismatch()) { youngAdultInput.focus(); return; }
      const attendedCount = attendedInput.value === "" ? null : Number(attendedInput.value);
      const youngAdultCount = youngAdultInput.value === "" ? null : Number(youngAdultInput.value);
      try {
        await ctx.withLocalMutation(() => ctx.store.saveEvent({ ...event, attendedCount, youngAdultCount }));
        ctx.announce("Counts saved.");
      } catch (err) {
        const msg = err instanceof ValidationError ? err.problems.join(" ") : "Could not save. Please try again.";
        ctx.announce(msg);
      }
    });
  }

  // ---- Attachments ----
  function renderAttachmentList(list) {
    const ul = main.querySelector("#ev-attachment-list");
    ul.innerHTML = list.length === 0
      ? `<li class="meta">No flyers yet.</li>`
      : list.map((a) => `
        <li class="ev-attachment-row" data-attachment-id="${a.id}">
          <span class="ev-attachment-row__icon">${escapeHtml(fileIcon(a.mimeType))}</span>
          <a href="#" data-view-attachment="${a.id}">${escapeHtml(a.fileName)}</a>
          <button type="button" class="btn btn--link btn--small" data-delete-attachment="${a.id}">Delete</button>
        </li>`).join("");
    ul.querySelectorAll("[data-view-attachment]").forEach((link) => {
      link.addEventListener("click", async (e) => {
        e.preventDefault();
        const url = await ctx.store.getEventAttachmentUrl(link.dataset.viewAttachment);
        window.open(url, "_blank", "noopener");
      });
    });
    ul.querySelectorAll("[data-delete-attachment]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await ctx.withLocalMutation(() => ctx.store.deleteEventAttachment(btn.dataset.deleteAttachment));
        const fresh = await ctx.store.listEventAttachments(event.id);
        renderAttachmentList(fresh);
        ctx.announce("Flyer deleted.");
      });
    });
  }
  renderAttachmentList(attachments);

  const attachmentInput = main.querySelector("#ev-attachment-input");
  const attachmentError = main.querySelector("#ev-attachment-error");
  attachmentInput.addEventListener("change", async () => {
    const file = attachmentInput.files[0];
    attachmentInput.value = "";
    if (!file) return;
    attachmentError.hidden = true;
    if (file.size > EVENT_ATTACHMENT_MAX_BYTES) {
      attachmentError.hidden = false;
      attachmentError.textContent = COPY.eventAttachmentTypeError;
      return;
    }
    try {
      await ctx.withLocalMutation(() => ctx.store.addEventAttachment(event.id, file));
      const fresh = await ctx.store.listEventAttachments(event.id);
      renderAttachmentList(fresh);
      ctx.announce(`${file.name} added.`);
    } catch (err) {
      attachmentError.hidden = false;
      attachmentError.textContent = err.message || COPY.eventAttachmentTypeError;
    }
  });

  // ---- Header press-menu (Edit / Delete) ----
  const pressBtn = main.querySelector(".card-header .press-btn");
  const pressMenu = main.querySelector("#ev-press-menu");
  wirePressMenu({ button: pressBtn, menu: pressMenu });
  pressMenu.querySelectorAll("[data-press-action]").forEach((item) => {
    item.addEventListener("click", async () => {
      const action = item.dataset.pressAction;
      if (action === "edit") ctx.navigate(`#/events/${event.id}/edit`);
      else if (action === "delete") {
        const confirmed = await confirmDialog({ title: COPY.eventDeleteConfirm });
        if (!confirmed) return;
        await ctx.withLocalMutation(() => ctx.store.deleteEvent(event.id));
        ctx.announce(COPY.eventDeleted);
        ctx.navigate("#/events");
      }
    });
  });

  // ---- focus=history deep link parity with partnerCard ----
  if (opts.query?.focus === "history") {
    main.querySelector("#ev-history-heading")?.focus();
  }
}
