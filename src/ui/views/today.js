import { COPY } from "../copy.js";
import { PRONG_META } from "../constants.js";
import { PRONG_ICON, icons } from "../components/icons.js";
import { escapeHtml, collapseAndRemove, isDesktopWidth } from "../dom.js";
import { todayStr, formatDisplayDate, addDays, daysBetween, isBefore } from "../../store/dateUtil.js";
import { advanceOnTouch } from "../../store/cadence.js";
import { DROP_REASONS } from "../constants.js";

const PROMISE_TRUNCATE_AT = 35;

function buildMailto(contact) {
  const subject = `Following up: ${contact.org}`;
  const greeting = contact.contactName ? `Hi ${contact.contactName},` : "Hi,";
  const middle = contact.promise
    ? `Just checking in on ${contact.promise}.`
    : "Wanted to check in and see how things are going.";
  const body = `${greeting}\r\n\r\n${middle}\r\n\r\nThanks,`;
  let url = `mailto:${encodeURIComponent(contact.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  if (url.length > 1800) {
    // Defensive cap: drop the body, keep the subject and recipient.
    url = `mailto:${encodeURIComponent(contact.email)}?subject=${encodeURIComponent(subject)}`;
  }
  return { url, plainText: `${subject}\n\n${greeting}\n\n${middle}\n\nThanks,` };
}

export async function mount(main, ctx, params, opts = {}) {
  const settings = await ctx.store.getSettings();
  // v2 (section 9.4): greeting name reads from settings.userName, replacing
  // the retired currentUser/ASSIGNEE_LABELS lookup.
  const currentUserName = settings.userName || "there";
  const today = todayStr();

  const allActive = await ctx.store.listContacts({ status: "active" });
  const dueList = allActive.filter((c) => c.nextFollowUpDate <= today);
  const comingUp = allActive.filter((c) => c.nextFollowUpDate > today).slice(0, 3);
  const overdueCount = dueList.filter((c) => isBefore(c.nextFollowUpDate, today)).length;
  // v3 (frontend-spec-v3.md section 2.5/5.3): "The old stale-calendar
  // re-export nudge is GONE (the live feed replaces it)." Removed on
  // purpose; calendarDirty/icsSequence still exist on the record for the
  // one-tap .ics download (section 2.5, unchanged), just no longer nag here.

  const backupDays = settings.lastBackupAt
    ? Math.floor((Date.now() - new Date(settings.lastBackupAt).getTime()) / 86400000)
    : null;
  const showBackupNag = backupDays === null || backupDays > 7;

  // v3 (section 5.3): the desktop-only events strip + right context rail.
  // Phone stays exactly as shipped (section 8 names no Today change there);
  // gated by isDesktopWidth() so mobile markup and behavior are untouched.
  const desktop = isDesktopWidth();
  let upcomingEvents = [];
  if (desktop) {
    const allEvents = await ctx.store.listEvents();
    const nowMs = Date.now();
    upcomingEvents = allEvents
      .filter((e) => e.eventDate >= today || (nowMs - new Date(e.createdAt).getTime()) < 48 * 3600 * 1000)
      .sort((a, b) => (a.eventDate < b.eventDate ? -1 : 1))
      .slice(0, 5)
      .map((e) => ({ ...e, isNew: (nowMs - new Date(e.createdAt).getTime()) < 48 * 3600 * 1000 }));
  }
  const syncStatusForRail = desktop ? await ctx.store.getSyncStatus() : null;

  main.innerHTML = `
    <div class="${desktop ? "today-grid" : ""}">
      <div class="today-grid__main">
        <h1 class="visually-hidden">Today</h1>
        <p class="greeting">${escapeHtml(COPY.todayGreeting(currentUserName))}</p>
        <p class="hero-due" id="due-hero">${escapeHtml(COPY.dueSummary(dueList.length, overdueCount))}</p>

        ${desktop && upcomingEvents.length ? eventsStripHTML(upcomingEvents) : ""}

        <div id="nudges"></div>

        ${dueList.length === 0 ? emptyStateHTML() : `<ul class="triage-queue" id="triage-queue"></ul>`}

        ${!desktop && comingUp.length && dueList.length > 0 ? comingUpHTML(comingUp) : ""}
      </div>
      ${desktop ? `<aside class="today-grid__aside" aria-label="Coming up">${asideHTML(comingUp, upcomingEvents, syncStatusForRail, showBackupNag)}</aside>` : ""}
    </div>
  `;

  function eventsStripHTML(events) {
    return `
      <div class="evstrip">
        <p class="evstrip__eyebrow">Events, new and coming up</p>
        ${events.map((e) => `
          <div class="evstrip__row">
            <a href="#/events/${e.id}"><b>${escapeHtml(e.name)}</b></a>
            ${e.isNew ? `<span class="pill pill--new">New</span>` : ""}
            <span class="meta">${e.eventDate >= today ? escapeHtml(formatDisplayDate(e.eventDate)) : "planning"}</span>
          </div>`).join("")}
      </div>`;
  }

  function asideHTML(comingUpList, events, syncStatus, showBackup) {
    const items = [
      ...comingUpList.map((c) => `${escapeHtml(formatDisplayDate(c.nextFollowUpDate))}: ${escapeHtml(c.org)}`),
      ...events.filter((e) => e.eventDate >= today).slice(0, 3).map((e) => `${escapeHtml(formatDisplayDate(e.eventDate))}: ${escapeHtml(e.name)}`),
    ];
    return `
      <div class="ctxbox"><p class="ctxbox__t">Coming up</p>${items.length ? `<p class="meta">${items.join("<br>")}</p>` : `<p class="meta">Nothing on the horizon yet.</p>`}</div>
      ${showBackup ? `<div class="ctxbox"><p class="ctxbox__t">Backup</p><p class="meta">Grab an extra copy this week?</p><a class="btn btn--tonal btn--small" href="#/settings/backup">Download</a></div>` : ""}
      <div class="ctxbox"><p class="ctxbox__t">This device</p><p class="meta">${syncStatus ? escapeHtml(syncStatus.state === "synced" ? COPY.syncedLabel : COPY.syncingLabel) : ""}</p></div>
    `;
  }

  // Skip the due-summary announcement on the internal remount that follows a
  // triage action clearing the last card: that remount's job is only to show
  // the empty state, and re-announcing the count would clobber the "Logged" /
  // "Snoozed" / "Dropped" toast the user just triggered (SC 4.1.3, one clear
  // announcement per action).
  if (!opts.skipDueAnnounce) {
    ctx.announce(COPY.dueSummary(dueList.length, overdueCount));
  }

  renderNudges();

  if (dueList.length > 0) {
    const ul = main.querySelector("#triage-queue");
    for (const contact of dueList) {
      ul.appendChild(buildCardEl(contact));
    }
  }

  // v2 (section 2.1): the caught-up state is JUST one centered line with a
  // small line-art icon above it. No buttons, no "Next up" line (the Add tab
  // covers those now); centered both vertically and horizontally.
  function emptyStateHTML() {
    return `
      <div class="empty-state empty-state--centered" id="empty-anchor" tabindex="-1">
        ${icons.checkedCard()}
        <h2>${escapeHtml(COPY.todayEmptyTitle)}</h2>
      </div>
    `;
  }

  function comingUpHTML(upcoming) {
    return `
      <section class="coming-up">
        <h2>Coming up</h2>
        <ul class="partner-list">
          ${upcoming.map((c) => `
            <li class="partner-row" style="cursor:default">
              <div class="partner-row__top">
                <span class="partner-row__org">${escapeHtml(c.org)}</span>
                <span class="meta">${escapeHtml(formatDisplayDate(c.nextFollowUpDate))}</span>
              </div>
            </li>`).join("")}
        </ul>
      </section>
    `;
  }

  function renderNudges() {
    const wrap = main.querySelector("#nudges");
    if (!wrap) return; // the desktop aside carries the backup nudge instead (see asideHTML above)
    const parts = [];
    // v3: on desktop the right context rail already shows the backup nudge
    // (asideHTML), so the inline card is phone-only to avoid saying the
    // same thing twice on one screen.
    if (showBackupNag && !desktop) {
      parts.push(`
        <div class="nudge-card" id="nudge-backup">
          <p>${escapeHtml(backupDays === null ? COPY.backupStaleNag(null) : COPY.backupStaleNag(backupDays))}</p>
          <div class="btn-row">
            <button class="btn btn--tonal btn--small" id="nudge-backup-export">Export</button>
            <button class="btn btn--ghost btn--small" id="nudge-backup-later">Later</button>
          </div>
        </div>`);
    }
    // v3 (section 2.5/5.3): the old stale-calendar re-export nudge is
    // retired outright (the live feed replaces it), not just moved.
    wrap.innerHTML = parts.join("");
    const laterBtn = main.querySelector("#nudge-backup-later");
    if (laterBtn) laterBtn.addEventListener("click", () => main.querySelector("#nudge-backup").remove());
    const exportBtn = main.querySelector("#nudge-backup-export");
    if (exportBtn) exportBtn.addEventListener("click", () => ctx.navigate("#/settings/backup"));
  }

  function buildCardEl(contact) {
    const li = document.createElement("li");
    li.dataset.id = contact.id;
    renderCard(li, contact, "default");
    return li;
  }

  function statusPillHTML(contact) {
    if (isBefore(contact.nextFollowUpDate, today)) {
      const days = daysBetween(contact.nextFollowUpDate, today);
      return `<span class="chip chip--overdue">${icons.clock()}${escapeHtml(COPY.overdueChip(days))}</span>`;
    }
    return `<span class="chip chip--due">${icons.clock()}${escapeHtml(COPY.dueTodayChip.replace(".", ""))}</span>`;
  }

  function prongChipHTML(prong) {
    const meta = PRONG_META[prong];
    const iconFn = PRONG_ICON[prong];
    return `<span class="chip chip--prong-${prong}">${iconFn()}${escapeHtml(meta.label)}</span>`;
  }

  /**
   * v2 (section 2.2): short promises render as today (a static chip). Longer
   * ones render as a truncated, tappable chip. "Promised: " is static text
   * OUTSIDE the <button> (Frederick WATCH 12, SC 2.5.3 Label in Name): the
   * button's accessible name is the promise text alone, so the visible
   * "Promised: " prefix must never live inside it.
   */
  function promisePillHTML(contact) {
    if (!contact.promise) return "";
    const full = contact.promise;
    if (full.length <= PROMISE_TRUNCATE_AT) {
      return `<span class="chip chip--muted">Promised: ${escapeHtml(full)}</span>`;
    }
    const truncated = full.slice(0, PROMISE_TRUNCATE_AT).replace(/\s+$/, "");
    return `Promised: <button type="button" class="chip chip--muted chip--expandable" data-promise-toggle aria-expanded="false" aria-label="${escapeHtml(full)}">${escapeHtml(truncated)}…</button>`;
  }

  function wirePromiseToggle(li, contact) {
    const btn = li.querySelector("[data-promise-toggle]");
    if (!btn) return;
    const full = contact.promise;
    const truncated = full.slice(0, PROMISE_TRUNCATE_AT).replace(/\s+$/, "") + "…";
    btn.addEventListener("click", () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!expanded));
      btn.textContent = expanded ? truncated : full;
    });
  }

  function renderCard(li, contact, mode) {
    li.className = `tri-card tri-card--${contact.prong}${isBefore(contact.nextFollowUpDate, today) ? " tri-card--overdue" : ""}`;
    const isDormant = contact.stage === "dormant";

    li.innerHTML = `
      <p class="tri-card__org">${escapeHtml(contact.org)}</p>
      <p class="tri-card__meta">
        ${contact.contactName ? escapeHtml(contact.contactName) + " ·" : ""}
        ${prongChipHTML(contact.prong)}
      </p>
      ${isDormant
        ? `<p class="tri-card__action">${escapeHtml(COPY.dormantCardLine(contact.org))}</p>`
        : `<p class="tri-card__action">${escapeHtml(contact.nextActionText)}</p>
           <div class="tri-card__status">
             ${statusPillHTML(contact)}
             ${promisePillHTML(contact)}
           </div>`}
      <div class="btn-row" id="tri-actions"></div>
      <div id="tri-panel"></div>
    `;

    wirePromiseToggle(li, contact);
    const actions = li.querySelector("#tri-actions");
    const panel = li.querySelector("#tri-panel");

    if (mode === "default") {
      if (isDormant) {
        actions.innerHTML = `
          <button class="btn btn--primary" data-act="revive">Revive</button>
          <button class="btn btn--ghost" data-act="drop">Drop</button>`;
        actions.querySelector('[data-act="revive"]').addEventListener("click", () => reviveContact(contact, li));
        actions.querySelector('[data-act="drop"]').addEventListener("click", () => renderCard(li, contact, "drop"));
      } else {
        actions.innerHTML = `
          <button class="btn btn--primary" data-act="do-now">Do now</button>
          <button class="btn btn--tonal" data-act="snooze">Snooze</button>
          <button class="btn btn--ghost" data-act="drop">Drop</button>`;
        actions.querySelector('[data-act="do-now"]').addEventListener("click", () => doNow(contact, li));
        actions.querySelector('[data-act="snooze"]').addEventListener("click", () => renderCard(li, contact, "snooze"));
        actions.querySelector('[data-act="drop"]').addEventListener("click", () => renderCard(li, contact, "drop"));
      }
      return;
    }

    if (mode === "snooze") {
      panel.innerHTML = `
        <div class="snooze-panel">
          <div class="btn-row">
            <button class="btn btn--tonal" data-snooze="1">Tomorrow</button>
            <button class="btn btn--tonal" data-snooze="3">In 3 days</button>
            <button class="btn btn--tonal" data-snooze="7">Next week</button>
            <button class="btn btn--ghost" data-snooze="pick">Pick a date</button>
          </div>
          <div class="field" id="snooze-pick-wrap" style="display:none; margin-top: var(--sp-3)">
            <label for="snooze-date">Snooze to</label>
            <input type="date" id="snooze-date" min="${today}">
          </div>
          <div class="field" style="margin-top: var(--sp-3)">
            <label for="snooze-reason">Reason (optional)</label>
            <input type="text" id="snooze-reason" maxlength="120">
          </div>
          <div class="btn-row">
            <button class="btn btn--primary" id="snooze-confirm" style="display:none">Confirm</button>
            <button class="btn btn--ghost" id="snooze-cancel">Cancel</button>
          </div>
        </div>`;
      let chosenDate = null;
      const confirmBtn = panel.querySelector("#snooze-confirm");
      const pickWrap = panel.querySelector("#snooze-pick-wrap");
      const dateInput = panel.querySelector("#snooze-date");
      panel.querySelectorAll("[data-snooze]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.snooze === "pick") {
            pickWrap.style.display = "";
            dateInput.focus();
          } else {
            chosenDate = addDays(today, Number(btn.dataset.snooze));
            pickWrap.style.display = "none";
          }
          confirmBtn.style.display = "";
        });
      });
      dateInput.addEventListener("change", () => { chosenDate = dateInput.value; });
      confirmBtn.addEventListener("click", () => {
        const finalDate = pickWrap.style.display === "none" ? chosenDate : dateInput.value;
        if (finalDate) snoozeContact(contact, li, finalDate);
      });
      panel.querySelector("#snooze-cancel").addEventListener("click", () => renderCard(li, contact, "default"));
      dateInput.focus();
      return;
    }

    if (mode === "drop") {
      panel.innerHTML = `
        <div class="drop-panel">
          <fieldset class="field">
            <legend>Why are you dropping this partner?</legend>
            ${DROP_REASONS.map((r) => `
              <label style="display:block; font-weight:400; margin-bottom:4px;">
                <input type="radio" name="drop-reason-${contact.id}" value="${escapeHtml(r)}">
                ${escapeHtml(r)}
              </label>`).join("")}
            <label style="display:block; font-weight:400;">
              <input type="radio" name="drop-reason-${contact.id}" value="Other">
              Other
            </label>
          </fieldset>
          <div class="field" id="drop-other-wrap" style="display:none">
            <label for="drop-other-text">Say more (optional)</label>
            <input type="text" id="drop-other-text" maxlength="140">
          </div>
          <div class="btn-row">
            <button class="btn btn--ghost" id="drop-confirm">Confirm drop</button>
            <button class="btn btn--link" id="drop-cancel">Cancel</button>
          </div>
        </div>`;
      const otherWrap = panel.querySelector("#drop-other-wrap");
      panel.querySelectorAll(`input[name="drop-reason-${contact.id}"]`).forEach((r) => {
        r.addEventListener("change", () => { otherWrap.style.display = r.value === "Other" && r.checked ? "" : otherWrap.style.display; });
      });
      panel.addEventListener("change", (e) => {
        if (e.target.name === `drop-reason-${contact.id}`) {
          otherWrap.style.display = e.target.value === "Other" ? "" : "none";
        }
      });
      panel.querySelector("#drop-confirm").addEventListener("click", () => {
        const checked = panel.querySelector(`input[name="drop-reason-${contact.id}"]:checked`);
        if (!checked) { panel.querySelector("legend").focus?.(); return; }
        let reason = checked.value;
        if (reason === "Other") {
          const extra = panel.querySelector("#drop-other-text").value.trim();
          reason = extra ? `Other: ${extra}` : "Other";
        }
        dropContact(contact, li, reason);
      });
      panel.querySelector("#drop-cancel").addEventListener("click", () => renderCard(li, contact, "default"));
      panel.querySelector('input[type="radio"]').focus();
      return;
    }

    if (mode === "confirm") {
      panel.innerHTML = `
        <div class="confirm-panel">
          <p>${escapeHtml(COPY.doNowConfirmTitle)}</p>
          <div class="btn-row">
            <button class="btn btn--primary" id="confirm-log">${escapeHtml(COPY.doNowConfirmLogIt)}</button>
            <button class="btn btn--ghost" id="confirm-not-yet">${escapeHtml(COPY.doNowConfirmNotYet)}</button>
          </div>
        </div>`;
      panel.querySelector("#confirm-log").addEventListener("click", () => logContact(contact, li));
      panel.querySelector("#confirm-not-yet").addEventListener("click", () => renderCard(li, contact, "default"));
      panel.querySelector("#confirm-log").focus();
      return;
    }

    if (mode === "no-email") {
      const { plainText } = buildMailto(contact);
      panel.innerHTML = `
        <div class="confirm-panel">
          <p class="meta">No email on file for ${escapeHtml(contact.contactName || contact.org)}.</p>
          <div class="btn-row">
            <button class="btn btn--tonal" id="copy-draft">${icons.copy()}Copy draft</button>
            ${contact.phone ? `<a class="btn btn--ghost" href="tel:${escapeHtml(contact.phone)}">${icons.phone()}${escapeHtml(contact.phone)}</a>` : ""}
            <button class="btn btn--link" id="no-email-cancel">Cancel</button>
          </div>
        </div>`;
      panel.querySelector("#copy-draft").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(plainText);
          ctx.announce("Draft copied to clipboard.");
        } catch {
          ctx.announce("Could not copy automatically. Select and copy the draft text yourself.");
        }
        renderCard(li, contact, "confirm");
      });
      panel.querySelector("#no-email-cancel").addEventListener("click", () => renderCard(li, contact, "default"));
      panel.querySelector("#copy-draft").focus();
    }
  }

  function doNow(contact, li) {
    if (contact.email) {
      const { url } = buildMailto(contact);
      window.location.href = url;
      renderCard(li, contact, "confirm");
    } else {
      renderCard(li, contact, "no-email");
    }
  }

  function moveFocusAfterRemoval(li) {
    const ul = main.querySelector("#triage-queue");
    const next = li.nextElementSibling;
    collapseAndRemove(li, () => {
      if (next) {
        const btn = next.querySelector("button");
        if (btn) btn.focus();
      } else if (ul && ul.children.length === 0) {
        // Queue is now empty: re-mount to show the empty state cleanly,
        // without stepping on the toast that is still being announced.
        mount(main, ctx, [], { skipDueAnnounce: true }).then(() => {
          main.querySelector("#empty-anchor")?.focus();
        });
      } else {
        main.querySelector("#due-hero")?.focus();
      }
    });
  }

  async function logContact(contact, li) {
    const settingsNow = await ctx.store.getSettings();
    const updates = advanceOnTouch(contact, settingsNow.cadenceDefaults, today);
    await ctx.withLocalMutation(async () => {
      await ctx.store.saveContact({ ...contact, ...updates });
      await ctx.store.saveActivity({
        contactIds: [contact.id], // v2: contactIds replaces contactId
        date: today,
        title: `Followed up with ${contact.org}`,
        prong: contact.prong,
        eventTag: contact.eventTag || "",
        deliverableCode: null,
        preEts: false,
        status: "completed",
        partnerTypes: [],
        reportParagraph: "",
        pasteTarget: "",
        quarterKey: "",
        assignee: "niko", // v2: dormant, always stamped
        source: "triage",
        notes: "",
        archivedAt: null,
      });
    });
    ctx.announce(COPY.loggedToast(formatDisplayDate(updates.nextFollowUpDate)));
    moveFocusAfterRemoval(li);
  }

  async function snoozeContact(contact, li, dateStr) {
    await ctx.withLocalMutation(() => ctx.store.saveContact({ ...contact, nextFollowUpDate: dateStr }));
    ctx.announce(COPY.snoozeToast(formatDisplayDate(dateStr)));
    moveFocusAfterRemoval(li);
  }

  async function dropContact(contact, li, reason) {
    await ctx.withLocalMutation(() => ctx.store.archiveContact(contact.id, reason));
    ctx.announce(COPY.droppedToast);
    moveFocusAfterRemoval(li);
  }

  async function reviveContact(contact, li) {
    const settingsNow = await ctx.store.getSettings();
    const days = settingsNow.cadenceDefaults.warming;
    const nextDate = addDays(today, days);
    await ctx.withLocalMutation(() => ctx.store.saveContact({ ...contact, stage: "warming", nextFollowUpDate: nextDate }));
    ctx.announce(`Revived. Next follow-up ${formatDisplayDate(nextDate)}.`);
    moveFocusAfterRemoval(li);
  }
}
