// The (i) note editor (frontend-spec-v2.md section 7.4 + 7.5). Route
// #/activity/:id/note. Edits the notes of an EXISTING activity in place;
// NEVER creates a new one. Also carries the Archive and Delete affordances
// for the activity (section 7.5), so the Log/card rows stay clean.
//
// There is no single-activity getter in the DataStore contract (frozen,
// section 12), so this composes the two existing listActivities() filters
// (default non-archived, and archived: true) to find the record by id,
// rather than inventing a new contract method.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";
import { formatDisplayDate } from "../../store/dateUtil.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { confirmDialog } from "../components/confirmDialog.js";

async function findActivity(ctx, id) {
  const [nonArchived, archived] = await Promise.all([
    ctx.store.listActivities(),
    ctx.store.listActivities({ archived: true }),
  ]);
  return [...nonArchived, ...archived].find((a) => a.id === id) || null;
}

export async function mount(main, ctx, params, opts = {}) {
  const id = params[0];
  const returnHash = opts.query?.return ? `#/${opts.query.return}` : "#/log";
  const activity = await findActivity(ctx, id);

  if (!activity) {
    main.innerHTML = `<h1>Activity not found</h1><p><a href="${returnHash}">Back</a></p>`;
    return;
  }

  main.innerHTML = `
    <h1 class="visually-hidden">Activity note</h1>
    <p class="tri-card__org">${escapeHtml(activity.title)}</p>
    <p class="meta">${escapeHtml(formatDisplayDate(activity.date))}</p>

    <div class="field">
      <label for="note-textarea">Notes</label>
      <textarea id="note-textarea" maxlength="1000">${escapeHtml(activity.notes)}</textarea>
      <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
      <p class="field__warning" id="note-warning" hidden></p>
    </div>

    <div class="btn-row">
      <button type="button" class="btn btn--primary" id="note-save">Save changes</button>
      <button type="button" class="btn btn--link" id="note-cancel">Cancel</button>
    </div>

    <div class="btn-row" style="margin-top: var(--sp-6)">
      <button type="button" class="btn btn--ghost" id="note-archive">${activity.archivedAt ? "Restore" : "Archive"}</button>
      <button type="button" class="btn btn--ghost" id="note-delete">Delete</button>
    </div>
  `;

  const textarea = main.querySelector("#note-textarea");
  const warning = main.querySelector("#note-warning");
  textarea.addEventListener("blur", () => {
    const flagged = looksLikeStudentPII(textarea.value);
    warning.hidden = !flagged;
    warning.textContent = flagged ? COPY.piiSoftWarning : "";
  });

  main.querySelector("#note-save").addEventListener("click", async () => {
    await ctx.withLocalMutation(() => ctx.store.updateActivityNote(activity.id, textarea.value.trim()));
    ctx.announce(COPY.noteSaved);
    ctx.navigate(returnHash);
  });

  main.querySelector("#note-cancel").addEventListener("click", () => {
    ctx.navigate(returnHash);
  });

  main.querySelector("#note-archive").addEventListener("click", async () => {
    if (activity.archivedAt) {
      await ctx.withLocalMutation(() => ctx.store.restoreActivity(activity.id));
      ctx.announce(COPY.activityRestoredToast);
    } else {
      await ctx.withLocalMutation(() => ctx.store.archiveActivity(activity.id));
      ctx.announce(COPY.activityArchivedToast);
    }
    ctx.navigate(returnHash);
  });

  main.querySelector("#note-delete").addEventListener("click", async () => {
    const confirmed = await confirmDialog({ title: COPY.deleteActivityConfirm });
    if (!confirmed) return;
    await ctx.withLocalMutation(() => ctx.store.deleteActivity(activity.id));
    ctx.announce(COPY.activityDeletedToast);
    ctx.navigate(returnHash);
  });
}
