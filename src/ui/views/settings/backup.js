// Settings > Backup (frontend-spec-v2.md section 8.1): the export/import
// block + the rich merge-result review UI, moved from more.js UNCHANGED in
// behavior.
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";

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
    ${backLinkHTML()}
    <h1>Backup</h1>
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
  `;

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
}
