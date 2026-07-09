import { COPY } from "../copy.js";
import { APP_NAME, ASSIGNEE_LABELS } from "../constants.js";
import { icons } from "../components/icons.js";
import { escapeHtml } from "../dom.js";
import { buildFollowUpsCalendar, buildWeeklyReminderCalendar, downloadICS } from "../../store/icsBuilder.js";
import { WEEKDAY_OPTIONS } from "../constants.js";

function daysAgo(iso) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

function downloadJSONFile(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function diffTableHTML(fields) {
  if (!fields.length) return "";
  return `
    <table class="diff-table">
      <thead><tr><th scope="col">Field</th><th scope="col">Mine</th><th scope="col">Theirs</th></tr></thead>
      <tbody>
        ${fields.map((f) => `<tr><th scope="row">${escapeHtml(f.field)}</th><td>${escapeHtml(String(f.mine ?? ""))}</td><td>${escapeHtml(String(f.theirs ?? ""))}</td></tr>`).join("")}
      </tbody>
    </table>`;
}

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();
  let mergeResult = null;
  let conflictIndex = 0;

  main.innerHTML = `
    <h1>More</h1>

    <section class="more-section" aria-labelledby="s-backup">
      <h2 id="s-backup">Backup</h2>
      <p class="meta" id="backup-status">${settings.lastBackupAt ? COPY.backupChip(daysAgo(settings.lastBackupAt)) : COPY.backupChip(null)}</p>
      <p class="field__help">${escapeHtml(COPY.exportWarning)}</p>
      <div class="btn-row">
        <button class="btn btn--primary" id="export-backup">Export a backup</button>
        <label class="btn btn--tonal" for="import-file" style="cursor:pointer">Import</label>
        <input type="file" id="import-file" accept="application/json,.json" class="visually-hidden">
      </div>
      <p class="field__help">${escapeHtml(COPY.syncNote)}</p>
      <p class="field__help">${escapeHtml(COPY.importSettingsNote)}</p>
      <div id="import-result"></div>
    </section>

    <section class="more-section" aria-labelledby="s-cal">
      <h2 id="s-cal">Calendar</h2>
      <div class="btn-row">
        <button class="btn btn--tonal" id="export-ics">Export all upcoming follow-ups (.ics)</button>
        <button class="btn btn--tonal" id="export-weekly-ics">Create weekly reminder (.ics)</button>
      </div>
      <div class="field" style="max-width:200px; margin-top:var(--sp-3)">
        <label for="alarm-time">Reminder time</label>
        <input type="time" id="alarm-time" value="${settings.alarmTime}">
      </div>
      <div class="field" style="max-width:220px">
        <label for="review-day">Weekly reminder day</label>
        <select id="review-day">
          ${WEEKDAY_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === settings.reviewDay ? "selected" : ""}>${o.label}</option>`).join("")}
        </select>
      </div>
      <p class="meta">Timezone: America/Chicago</p>
    </section>

    <section class="more-section" aria-labelledby="s-people">
      <h2 id="s-people">People</h2>
      <fieldset class="field">
        <legend>Who's using Throughline right now</legend>
        <div class="segmented">
          ${Object.keys(ASSIGNEE_LABELS).map((a) => `
            <label><input type="radio" name="current-user" value="${a}" ${settings.currentUser === a ? "checked" : ""}> ${ASSIGNEE_LABELS[a]}</label>`).join("")}
        </div>
      </fieldset>
    </section>

    <section class="more-section" aria-labelledby="s-rhythm">
      <h2 id="s-rhythm">Follow-up rhythm defaults</h2>
      ${["new", "warming", "established", "dormant"].map((s) => `
        <div class="field" style="max-width:220px">
          <label for="cadence-${s}">${s[0].toUpperCase()}${s.slice(1)}, starting point, change anytime</label>
          <input type="number" id="cadence-${s}" min="1" max="365" value="${settings.cadenceDefaults[s]}">
        </div>`).join("")}
    </section>

    <section class="more-section" aria-labelledby="s-install">
      <h2 id="s-install">Install Throughline</h2>
      <div id="install-hint"></div>
    </section>

    <section class="more-section" aria-labelledby="s-data">
      <h2 id="s-data">Data</h2>
      <button class="btn btn--ghost" id="clear-all-btn">Clear all data</button>
    </section>

    <section class="more-section" aria-labelledby="s-about">
      <h2 id="s-about">About</h2>
      <p class="meta">Throughline v1-core (demo build)</p>
      <p class="meta">${escapeHtml(COPY.aboutAgeLine)}</p>
      <p class="meta">${escapeHtml(COPY.aboutDisclaimer)}</p>
      <p class="meta">${escapeHtml(COPY.neverStudentDataFooter)}</p>
    </section>

    <dialog class="confirm-dialog" id="clear-dialog">
      <h2>Clear all data</h2>
      <p>This permanently erases every partner, activity, and setting on this device. This cannot be undone from within the app. Export a backup first if you are not sure.</p>
      <div class="field">
        <label for="erase-confirm-input">Type ERASE to confirm</label>
        <input type="text" id="erase-confirm-input" autocomplete="off">
      </div>
      <div class="btn-row">
        <button class="btn btn--ghost" id="erase-confirm-btn" disabled>Erase everything</button>
        <button class="btn btn--link" id="erase-cancel-btn">Cancel</button>
      </div>
    </dialog>
  `;

  // ---- Backup ----
  main.querySelector("#export-backup").addEventListener("click", async () => {
    const file = await ctx.withLocalMutation(() => ctx.store.exportAll());
    downloadJSONFile(`throughline-backup-${new Date().toISOString().slice(0, 10)}.json`, file);
    const s = await ctx.store.getSettings();
    main.querySelector("#backup-status").textContent = COPY.backupChip(daysAgo(s.lastBackupAt));
    ctx.announce("Backup exported.");
  });

  main.querySelector("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const resultWrap = main.querySelector("#import-result");
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      resultWrap.innerHTML = `<div class="nudge-card"><p>This file is not valid JSON. Nothing was changed.</p></div>`;
      return;
    }
    try {
      mergeResult = await ctx.withLocalMutation(() => ctx.store.importAll(parsed));
      conflictIndex = 0;
      renderImportResult();
      ctx.announce("Import complete. Review the changes below.");
    } catch (err) {
      resultWrap.innerHTML = `<div class="nudge-card"><p>${escapeHtml(err.message || "Could not import this file.")} Nothing was changed.</p></div>`;
    }
    e.target.value = "";
  });

  function renderImportResult() {
    const wrap = main.querySelector("#import-result");
    if (!mergeResult) { wrap.innerHTML = ""; return; }
    const { added, updated, conflicts, needsFix, snapshotFileName } = mergeResult;

    const addedHTML = added.length
      ? `<div class="merge-section"><h3>Added (${added.length})</h3><ul>${added.map((r) => `<li>${escapeHtml(r.label)}</li>`).join("")}</ul></div>`
      : "";

    const updatedHTML = updated.length
      ? `<div class="merge-section"><h3>Updated (${updated.length})</h3>
          ${updated.map((r) => `
            <div class="merge-record" data-updated-id="${r.id}" data-kind="${r.kind}">
              <p class="merge-record__label">${escapeHtml(r.label)}</p>
              ${diffTableHTML(r.fields)}
              <button class="btn btn--link" data-keep-mine="${r.id}" data-kind="${r.kind}">Keep mine instead</button>
            </div>`).join("")}
        </div>`
      : "";

    const needsFixHTML = needsFix.length
      ? `<div class="merge-section"><h3>Needs a fix (${needsFix.length})</h3>
          <p class="meta">These records from the imported file were not added because something did not fit (usually a missing next follow-up date). Nothing was applied. Re-enter these by hand if you still want them.</p>
          ${needsFix.map((r) => `<div class="merge-record"><p class="merge-record__label">${escapeHtml(r.label)}</p>${diffTableHTML(r.fields.map((f) => ({ field: "problem", mine: null, theirs: f.theirs })))}</div>`).join("")}
        </div>`
      : "";

    let conflictHTML = "";
    if (conflicts.length) {
      if (conflictIndex >= conflicts.length) {
        conflictHTML = `<div class="merge-section"><h3>Conflicts</h3><p>All conflicts reviewed.</p></div>`;
      } else {
        const c = conflicts[conflictIndex];
        conflictHTML = `
          <div class="merge-section">
            <h3>Conflicts</h3>
            <p class="stepper-count">${conflictIndex + 1} of ${conflicts.length}</p>
            <div class="merge-record">
              <p class="merge-record__label">${escapeHtml(c.label)}</p>
              ${diffTableHTML(c.fields)}
              <div class="btn-row">
                <button class="btn btn--tonal" id="conflict-keep-mine">Keep mine</button>
                <button class="btn btn--tonal" id="conflict-take-theirs">Take theirs</button>
              </div>
            </div>
          </div>`;
      }
    }

    wrap.innerHTML = `
      <div class="card" style="margin-top: var(--sp-3)">
        <p class="meta">A safety copy of your data from just before this import was saved as ${escapeHtml(snapshotFileName)}.</p>
        <button class="btn btn--link" id="undo-import">Undo this import</button>
        ${addedHTML}${conflictHTML}${updatedHTML}${needsFixHTML}
        ${!added.length && !updated.length && !conflicts.length && !needsFix.length ? "<p>Nothing new. Your data already matched.</p>" : ""}
      </div>
    `;

    wrap.querySelector("#undo-import")?.addEventListener("click", async () => {
      await ctx.withLocalMutation(() => ctx.store.undoImport());
      mergeResult = null;
      wrap.innerHTML = "";
      ctx.announce("Import undone.");
    });

    wrap.querySelectorAll("[data-keep-mine]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await ctx.withLocalMutation(() => ctx.store.keepMineInstead(btn.dataset.kind, btn.dataset.keepMine));
        btn.closest(".merge-record").remove();
        ctx.announce("Kept your version.");
      });
    });

    const keepMineC = wrap.querySelector("#conflict-keep-mine");
    const takeTheirsC = wrap.querySelector("#conflict-take-theirs");
    if (keepMineC) {
      keepMineC.addEventListener("click", async () => {
        const c = conflicts[conflictIndex];
        await ctx.withLocalMutation(() => ctx.store.resolveImportConflict(c.kind, c.id, "mine"));
        conflictIndex += 1;
        renderImportResult();
      });
    }
    if (takeTheirsC) {
      takeTheirsC.addEventListener("click", async () => {
        const c = conflicts[conflictIndex];
        await ctx.withLocalMutation(() => ctx.store.resolveImportConflict(c.kind, c.id, "theirs"));
        conflictIndex += 1;
        renderImportResult();
      });
    }
  }

  // ---- Calendar ----
  main.querySelector("#export-ics").addEventListener("click", async () => {
    const s = await ctx.store.getSettings();
    const contacts = await ctx.store.listContacts({ status: "active" });
    const upcoming = contacts.filter((c) => c.nextFollowUpDate);
    downloadICS(`throughline-followups-${new Date().toISOString().slice(0, 10)}.ics`, buildFollowUpsCalendar(upcoming, s));
    await ctx.withLocalMutation(async () => {
      for (const c of upcoming) {
        if (c.calendarDirty) await ctx.store.saveContact({ id: c.id, calendarDirty: false });
      }
    });
    ctx.announce("Calendar file downloaded.");
  });
  main.querySelector("#export-weekly-ics").addEventListener("click", async () => {
    const s = await ctx.store.getSettings();
    downloadICS("throughline-weekly-reminder.ics", buildWeeklyReminderCalendar(s));
    ctx.announce("Weekly reminder file downloaded.");
  });
  main.querySelector("#alarm-time").addEventListener("change", async (e) => {
    await ctx.withLocalMutation(() => ctx.store.saveSettings({ alarmTime: e.target.value }));
  });
  main.querySelector("#review-day").addEventListener("change", async (e) => {
    await ctx.withLocalMutation(() => ctx.store.saveSettings({ reviewDay: e.target.value }));
  });

  // ---- People ----
  main.querySelectorAll('input[name="current-user"]').forEach((r) => {
    r.addEventListener("change", async (e) => {
      if (e.target.checked) {
        await ctx.withLocalMutation(() => ctx.store.saveSettings({ currentUser: e.target.value }));
        ctx.settings = await ctx.store.getSettings();
      }
    });
  });

  // ---- Rhythm defaults ----
  ["new", "warming", "established", "dormant"].forEach((s) => {
    main.querySelector(`#cadence-${s}`).addEventListener("change", async (e) => {
      const current = await ctx.store.getSettings();
      const cadenceDefaults = { ...current.cadenceDefaults, [s]: Number(e.target.value) || current.cadenceDefaults[s] };
      await ctx.withLocalMutation(() => ctx.store.saveSettings({ cadenceDefaults }));
    });
  });

  // ---- Install hint ----
  const installWrap = main.querySelector("#install-hint");
  if (ctx.isStandalone()) {
    installWrap.innerHTML = `<p class="meta">Throughline is already installed on this device.</p>`;
  } else if (ctx.deferredInstallPrompt) {
    installWrap.innerHTML = `<button class="btn btn--tonal" id="install-btn">Add Throughline to your home screen</button>`;
    installWrap.querySelector("#install-btn").addEventListener("click", async () => {
      ctx.deferredInstallPrompt.prompt();
      await ctx.deferredInstallPrompt.userChoice;
      ctx.deferredInstallPrompt = null;
      installWrap.innerHTML = `<p class="meta">Thanks. Look for Throughline on your home screen.</p>`;
    });
  } else {
    installWrap.innerHTML = `<p class="meta">${icons.share()}${escapeHtml(COPY.pwaIOSInstallHint)}</p>`;
  }

  // ---- Data / clear all ----
  const dialog = main.querySelector("#clear-dialog");
  const eraseInput = main.querySelector("#erase-confirm-input");
  const eraseBtn = main.querySelector("#erase-confirm-btn");
  let lastFocused = null;

  main.querySelector("#clear-all-btn").addEventListener("click", () => {
    lastFocused = document.activeElement;
    dialog.showModal();
    eraseInput.value = "";
    eraseBtn.disabled = true;
    eraseInput.focus();
  });
  eraseInput.addEventListener("input", () => {
    eraseBtn.disabled = eraseInput.value.trim() !== "ERASE";
  });
  main.querySelector("#erase-cancel-btn").addEventListener("click", () => {
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    lastFocused?.focus();
  });
  eraseBtn.addEventListener("click", async () => {
    await ctx.store.wipeAll();
    dialog.close();
    ctx.announce("All data cleared.");
    window.location.hash = "#/today";
  });

  document.title = `More · ${APP_NAME}`;
}
