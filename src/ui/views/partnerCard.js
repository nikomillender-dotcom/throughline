// The character card (frontend-spec-v2.md section 5) [NEW flagship screen],
// extended by v2.1 (sections 1.4, 5.1, 7, 11). Route #/partners/:id. A row
// tap in Partners now opens THIS, not the edit form (section 3.1); the edit
// form moved to #/partners/:id/edit.
import { COPY } from "../copy.js";
import { PRONG_META, STAGE_LABELS, ACTIVITY_STATUS_LABELS, DROP_REASONS } from "../constants.js";
import { PRONG_ICON, icons } from "../components/icons.js";
import { escapeHtml, collapseAndRemove, isDesktopWidth } from "../dom.js";
import { wirePressMenu } from "../components/pressMenu.js";
import { confirmDialog } from "../components/confirmDialog.js";
import { rankBadgeHTML } from "../components/rankBadge.js";
import { formatDisplayDate, todayStr } from "../../store/dateUtil.js";
import { computeSupportRank, RANK_ORDER, POINTS_PER_RANK } from "../../store/supportRank.js";
import { startingPointDays, rhythmPhrase } from "../../store/cadence.js";

// v2.1 (section 5.1): the rank bar now leads with the shared circular
// rankBadge component (identical to the one on the partner row) instead of
// a bare serif letter, so the badge language is consistent everywhere it
// appears. The quiet (i) (section 11) sits right beside it.
function rankBarHTML(rank, pointsInRank, pointsToNext) {
  const idx = RANK_ORDER.indexOf(rank);
  const nextRank = RANK_ORDER[idx + 1];
  const fillPct = Math.round((pointsInRank / POINTS_PER_RANK) * 100);
  const ariaLabel = nextRank
    ? `Support rank ${rank}, ${fillPct}% of the way to ${nextRank}.`
    : `Support rank ${rank}, the highest rank.`;

  // Labels render UNDER each notch (never overlaid on the colored fill), so
  // there is never a text-vs-fill contrast problem to solve (SC 1.4.3): the
  // notch is a pure color/shape indicator, the label is always page-colored
  // text sitting below it.
  const notches = RANK_ORDER.map((r, i) => {
    let fill = "none";
    if (i < idx) fill = "full";
    else if (i === idx) fill = "partial";
    return `
      <div class="rank-notch-col">
        <div class="rank-notch rank-notch--${fill}" ${i === idx ? `style="--rank-fill:${fillPct}%"` : ""}></div>
        <span class="rank-notch__label">${r}</span>
      </div>`;
  }).join("");

  return `
    <div class="rank-bar-wrap">
      <div class="rank-badge-row">
        ${rankBadgeHTML(rank, { size: 40 })}
        <a class="rank-info-btn" href="#/settings/support-ranks" aria-label="${escapeHtml(COPY.rankExplainerLinkLabel)}">${icons.info()}</a>
      </div>
      <div class="rank-bar" role="img" aria-label="${escapeHtml(ariaLabel)}">${notches}</div>
    </div>`;
}

/**
 * v3 (frontend-spec-v3.md section 5.5): "show EVERY field we collect,
 * above the interaction history... if a field is empty, omit its row."
 * This is the DESKTOP richer character card; per section 8 the phone
 * screen stays exactly as shipped, so the extra rows (Times contacted,
 * Next follow-up + rhythm, Description) are added ONLY at desktop width,
 * gated by isDesktopWidth(). Layout only, no rank/promise rule changes.
 */
function infoRowsHTML(contact, desktopExtras) {
  const rows = [];
  if (contact.contactName) rows.push({ label: "Contact", value: escapeHtml(contact.contactName) });
  if (contact.jobTitle) rows.push({ label: "Job title", value: escapeHtml(contact.jobTitle) });
  rows.push({
    label: "Prong",
    value: `<span class="chip chip--prong-${contact.prong}">${PRONG_ICON[contact.prong]()}${escapeHtml(PRONG_META[contact.prong].label)}</span>`,
  });
  rows.push({ label: "Stage", value: `<span class="chip chip--muted">${escapeHtml(STAGE_LABELS[contact.stage])}</span>` });
  if (contact.eventTag) rows.push({ label: "Where we met", value: escapeHtml(contact.eventTag) });
  if (contact.email) rows.push({ label: "Email", value: `<a href="mailto:${encodeURIComponent(contact.email)}">${escapeHtml(contact.email)}</a>` });
  if (contact.phone) rows.push({ label: "Phone", value: `<a href="tel:${escapeHtml(contact.phone)}">${escapeHtml(contact.phone)}</a>` });

  if (desktopExtras) {
    const { timesContacted, lastContactedDisplay, nextFollowUpDisplay, rhythmLabel, description } = desktopExtras;
    if (timesContacted > 0) {
      rows.push({
        label: "Times contacted",
        value: `<b class="num">${timesContacted}</b>${lastContactedDisplay ? `, last on ${escapeHtml(lastContactedDisplay)}` : ""}`,
      });
    }
    if (nextFollowUpDisplay) {
      rows.push({ label: "Next follow-up", value: `${escapeHtml(nextFollowUpDisplay)} &middot; rhythm ${escapeHtml(rhythmLabel)}` });
    }
    if (description) rows.push({ label: "Description", value: escapeHtml(description) });
  }

  return `
    <dl class="card-info">
      ${rows.map((r) => `<div class="card-info__row"><dt>${escapeHtml(r.label)}</dt><dd>${r.value}</dd></div>`).join("")}
    </dl>`;
}

function historyRowHTML(activity) {
  const statusClass = activity.status === "completed" ? "chip--status-completed" : "chip--status-planning";
  const statusLabel = ACTIVITY_STATUS_LABELS[activity.status] || activity.status;
  const prongLabel = PRONG_META[activity.prong]?.label || activity.prong;
  // v2.1 (section 1.4): a small "Promise: kept" / "Promise: cleared" line on
  // the row for an activity whose promise was resolved (kept/cleared promises
  // are NOT shown in the open group; they live in the interaction history).
  const promiseHistoryLine =
    activity.promiseStatus === "kept" || activity.promiseStatus === "cleared"
      ? `<span class="meta">Promise: ${activity.promiseStatus}</span>`
      : "";
  return `
    <li class="history-row" data-activity-id="${activity.id}">
      <div class="history-row__main">
        <p class="history-row__title">${escapeHtml(activity.title)}</p>
        <div class="history-row__meta">
          <span class="meta">${escapeHtml(formatDisplayDate(activity.date))}</span>
          <span class="prong-icon-only" title="${escapeHtml(prongLabel)}">
            <span class="visually-hidden">${escapeHtml(prongLabel)}</span>
            ${PRONG_ICON[activity.prong] ? PRONG_ICON[activity.prong]() : ""}
          </span>
          <span class="chip ${statusClass}">${escapeHtml(statusLabel)}</span>
          ${promiseHistoryLine}
        </div>
      </div>
      <button type="button" class="icon-btn" data-note-btn aria-label="Open note for ${escapeHtml(activity.title)}">${icons.info()}</button>
    </li>`;
}

// v2.1 (section 1.4): one calm row per open promise: the text, its due date
// (or "no date"), and two quiet actions (Kept / Clear). Links into the
// source interaction's detail/editor (section 1.5).
function promiseRowHTML(activity, contactId) {
  const dateLabel = activity.promiseDueDate ? formatDisplayDate(activity.promiseDueDate) : COPY.promiseNoDate;
  const returnParam = encodeURIComponent(`partners/${contactId}`);
  return `
    <li class="promise-row" data-activity-id="${activity.id}">
      <div class="promise-row__main">
        <p class="promise-row__text">
          <a href="#/activity/${activity.id}/note?return=${returnParam}">${escapeHtml(activity.promise)}</a>
        </p>
        <p class="meta">${escapeHtml(dateLabel)}</p>
      </div>
      <div class="btn-row promise-row__actions">
        <button type="button" class="btn btn--tonal btn--small" data-promise-action="kept" data-activity-id="${activity.id}">${icons.checkCircle()}${escapeHtml(COPY.promiseKept)}</button>
        <button type="button" class="btn btn--ghost btn--small" data-promise-action="clear" data-activity-id="${activity.id}">${escapeHtml(COPY.promiseClear)}</button>
      </div>
    </li>`;
}

export async function mount(main, ctx, params, opts = {}) {
  const id = params[0];
  const contact = await ctx.store.getContact(id);

  if (!contact) {
    main.innerHTML = `<h1>Partner not found</h1><p><a href="#/partners">Back to Partners</a></p>`;
    return;
  }

  const today = todayStr();
  // Support-rank accrual counts ALL attached activities, INCLUDING archived
  // ones (Frederick WATCH 13: archive is a Log-visibility concept, not a
  // relationship-history eraser).
  const [visibleHistory, archivedHistory] = await Promise.all([
    ctx.store.listActivities({ contactId: id }),
    ctx.store.listActivities({ contactId: id, archived: true }),
  ]);
  const allAttached = [...visibleHistory, ...archivedHistory];
  // v2.1 (section 1.4, INV-9): only NON-archived activities with
  // promiseStatus "open" feed the open-promises group.
  const openPromises = visibleHistory.filter((a) => a.promiseStatus === "open");

  const settings = await ctx.store.getSettings();
  const { rank, pointsInRank, pointsToNext, slipped } = computeSupportRank(contact, allAttached, settings, today);
  const name = contact.contactName || contact.org;

  let rankLines = "";
  if (slipped) {
    rankLines = `<p class="rank-line">${escapeHtml(COPY.rankSlipLine(name, rank))}</p>`;
  } else {
    rankLines = `<p class="rank-line">${escapeHtml(COPY.rankLine(name, rank))}</p>`;
    const idx = RANK_ORDER.indexOf(rank);
    const nextRank = RANK_ORDER[idx + 1];
    // "Climbing is close" when less than one interaction's worth of points
    // remains to the next rank (a concrete, defensible threshold, never a quota).
    if (nextRank && pointsToNext <= 25) {
      rankLines += `<p class="rank-line rank-line--close">${escapeHtml(COPY.rankCloseLine(nextRank))}</p>`;
    }
  }

  let desktopExtras = null;
  if (isDesktopWidth()) {
    const settingsForRhythm = settings;
    const days = startingPointDays(contact, settingsForRhythm.cadenceDefaults);
    desktopExtras = {
      timesContacted: visibleHistory.length,
      lastContactedDisplay: visibleHistory[0] ? formatDisplayDate(visibleHistory[0].date) : null,
      nextFollowUpDisplay: contact.status === "active" && contact.nextFollowUpDate ? formatDisplayDate(contact.nextFollowUpDate) : null,
      rhythmLabel: rhythmPhrase(days),
      description: contact.notes,
    };
  }

  main.innerHTML = `
    <div class="card-header">
      <h1>${escapeHtml(contact.org)}</h1>
      <div class="row-press">
        <button type="button" class="press-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="card-press-menu" aria-label="Actions for ${escapeHtml(contact.org)}">
          ${icons.plus()}
        </button>
        <div class="press-menu" id="card-press-menu" role="menu" aria-orientation="vertical" hidden>
          <button type="button" role="menuitem" data-press-action="edit">Edit</button>
          <button type="button" role="menuitem" data-press-action="history">History</button>
          <button type="button" role="menuitem" data-press-action="log">${escapeHtml(COPY.logInteraction)}</button>
        </div>
      </div>
    </div>

    ${infoRowsHTML(contact, desktopExtras)}

    <section class="rank-section" aria-label="Support rank">
      ${rankBarHTML(rank, pointsInRank, pointsToNext)}
      ${rankLines}
    </section>

    ${openPromises.length > 0 ? `
    <section aria-labelledby="open-promises-heading" id="open-promises-section">
      <h2 id="open-promises-heading" tabindex="-1">${escapeHtml(COPY.openPromisesHeading)}</h2>
      <ul class="promise-list" id="open-promises-list">${openPromises.map((a) => promiseRowHTML(a, contact.id)).join("")}</ul>
    </section>` : ""}

    <div id="first-interaction-nudge"></div>

    <div class="btn-row" style="margin: var(--sp-4) 0">
      <button type="button" class="btn btn--primary" id="log-interaction-btn">${escapeHtml(COPY.logInteraction)}</button>
    </div>

    <section aria-labelledby="history-heading" id="history-section">
      <h2 id="history-heading" tabindex="-1">Interaction history</h2>
      ${visibleHistory.length === 0
        ? `<p class="meta">No interactions logged yet.</p>`
        : `<ul class="history-list" id="history-list">${visibleHistory.map(historyRowHTML).join("")}</ul>`}
    </section>

    <div class="btn-row" style="margin-top: var(--sp-6)">
      <button type="button" class="btn btn--ghost" id="archive-card-btn">Archive</button>
      <button type="button" class="btn btn--ghost" id="delete-card-btn">Delete</button>
    </div>
  `;

  main.querySelector("#log-interaction-btn").addEventListener("click", () => {
    ctx.navigate(`#/interaction/new?contactId=${contact.id}`);
  });

  // ---- v2.1 E3: the one-time first-interaction nudge on a fresh card ----
  if (opts.query?.nudge === "1") {
    const nudgeWrap = main.querySelector("#first-interaction-nudge");
    nudgeWrap.innerHTML = `
      <div class="nudge-card" id="first-nudge-card">
        <p>${escapeHtml(COPY.firstInteractionNudge(name))}</p>
        <div class="btn-row">
          <button class="btn btn--tonal btn--small" id="nudge-log-interaction">${escapeHtml(COPY.logInteraction)}</button>
          <button class="btn btn--ghost btn--small" id="nudge-dismiss">Dismiss</button>
        </div>
      </div>`;
    nudgeWrap.querySelector("#nudge-log-interaction").addEventListener("click", () => {
      ctx.navigate(`#/interaction/new?contactId=${contact.id}`);
    });
    nudgeWrap.querySelector("#nudge-dismiss").addEventListener("click", () => {
      nudgeWrap.querySelector("#first-nudge-card")?.remove();
    });
  }

  // ---- v2.1 (section 1.4): open-promise Kept / Clear actions ----
  main.querySelectorAll("[data-promise-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const activityId = btn.dataset.activityId;
      const activity = openPromises.find((a) => a.id === activityId);
      if (!activity) return;
      const status = btn.dataset.promiseAction === "kept" ? "kept" : "cleared";
      await ctx.withLocalMutation(() =>
        ctx.store.updateActivityPromise(activityId, activity.promise, activity.promiseDueDate, status)
      );
      ctx.announce(status === "kept" ? COPY.promiseMarkedKeptAnnounce : COPY.promiseClearedAnnounce);
      moveFocusAfterPromiseRemoval(activityId);
    });
  });

  function moveFocusAfterPromiseRemoval(activityId) {
    const row = main.querySelector(`.promise-row[data-activity-id="${activityId}"]`);
    if (!row) return;
    const next = row.nextElementSibling;
    collapseAndRemove(row, () => {
      if (next) {
        const focusTarget = next.querySelector("a, button");
        if (focusTarget) focusTarget.focus();
      } else {
        main.querySelector("#open-promises-heading")?.focus();
      }
    });
  }

  // ---- Header press-menu (Edit / History / Log an interaction) ----
  const pressBtn = main.querySelector(".card-header .press-btn");
  const pressMenu = main.querySelector("#card-press-menu");
  wirePressMenu({
    button: pressBtn,
    menu: pressMenu,
  });
  pressMenu.querySelectorAll("[data-press-action]").forEach((item) => {
    item.addEventListener("click", () => {
      const action = item.dataset.pressAction;
      if (action === "edit") ctx.navigate(`#/partners/${contact.id}/edit`);
      else if (action === "history") {
        main.querySelector("#history-heading")?.focus();
        main.querySelector("#history-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (action === "log") {
        ctx.navigate(`#/interaction/new?contactId=${contact.id}`);
      }
    });
  });

  // ---- Note buttons on each history row ----
  main.querySelectorAll("[data-note-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest("[data-activity-id]");
      ctx.navigate(`#/activity/${row.dataset.activityId}/note?return=${encodeURIComponent(`partners/${contact.id}`)}`);
    });
  });

  // ---- focus=history deep link (section 5) ----
  if (opts.query?.focus === "history") {
    const heading = main.querySelector("#history-heading");
    if (heading) {
      main.querySelector("#history-section")?.scrollIntoView({ behavior: "auto", block: "start" });
      heading.focus();
    }
  }

  // ---- Archive ----
  main.querySelector("#archive-card-btn").addEventListener("click", () => showArchivePanel());

  function showArchivePanel() {
    if (main.querySelector("#card-archive-panel")) return;
    const panel = document.createElement("div");
    panel.id = "card-archive-panel";
    panel.className = "card";
    panel.innerHTML = `
      <fieldset class="field">
        <legend>Why are you dropping this partner?</legend>
        ${DROP_REASONS.map((r) => `
          <label style="display:block; font-weight:400; margin-bottom:4px;">
            <input type="radio" name="card-archive-reason" value="${escapeHtml(r)}"> ${escapeHtml(r)}
          </label>`).join("")}
        <label style="display:block; font-weight:400;">
          <input type="radio" name="card-archive-reason" value="Other"> Other
        </label>
      </fieldset>
      <div class="btn-row">
        <button type="button" class="btn btn--ghost" id="confirm-card-archive">Confirm drop</button>
        <button type="button" class="btn btn--link" id="cancel-card-archive">Cancel</button>
      </div>
    `;
    main.appendChild(panel);
    panel.querySelector("#cancel-card-archive").addEventListener("click", () => panel.remove());
    panel.querySelector("#confirm-card-archive").addEventListener("click", async () => {
      const checked = panel.querySelector('input[name="card-archive-reason"]:checked');
      if (!checked) return;
      await ctx.withLocalMutation(() => ctx.store.archiveContact(contact.id, checked.value));
      ctx.announce(COPY.droppedToast);
      ctx.navigate("#/partners");
    });
    panel.querySelector('input[type="radio"]').focus();
  }

  // ---- Delete (section 9.2: yes/no, then the activities follow-up) ----
  main.querySelector("#delete-card-btn").addEventListener("click", async () => {
    const confirmed = await confirmDialog({ title: COPY.deletePartnerConfirm });
    if (!confirmed) return;

    // Frederick WATCH 13: count archived attachments too, or a partner whose
    // only attachments are archived silently skips the follow-up prompt.
    const hasAnyActivities = visibleHistory.length > 0 || archivedHistory.length > 0;

    let deleteOrphaned = false;
    if (hasAnyActivities) {
      deleteOrphaned = await confirmDialog({
        title: COPY.deleteActivitiesFollowUp,
        confirmLabel: "Delete them",
        cancelLabel: "Keep them",
      });
    }

    await ctx.withLocalMutation(() => ctx.store.deleteContact(contact.id, { deleteOrphanedActivities: deleteOrphaned }));
    ctx.announce(COPY.partnerDeletedToast);
    ctx.navigate("#/partners");
  });
}
