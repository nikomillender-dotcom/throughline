// The interaction detail/editor (frontend-spec-v2.md section 7.4 + 7.5,
// extended by v2.1 section 1.5 / C3). Route #/activity/:id/note. Edits the
// notes AND the promise of an EXISTING activity in place; NEVER creates a
// new one. Also carries the Archive and Delete affordances for the activity
// (section 7.5), so the Log/card rows stay clean.
//
// There is no single-activity getter in the DataStore contract (frozen,
// section 12), so this composes the two existing listActivities() filters
// (default non-archived, and archived: true) to find the record by id,
// rather than inventing a new contract method.
//
// v2.1 S7 (THE exact edge that mints a bad record, INV-9): emptying the
// promise text must, in the SAME save, force promiseStatus="none" and
// promiseDueDate=null; the status control hides whenever the text is empty
// (live, as the user types). coercePromiseFields is the one shared place
// this rule lives; it repairs the pair before it ever reaches the store.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";
import { formatDisplayDate } from "../../store/dateUtil.js";
import { looksLikeStudentPII } from "../../store/piiGuard.js";
import { coercePromiseFields } from "../../store/validators.js";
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

  const hasPromise = Boolean(activity.promise);

  main.innerHTML = `
    <h1 class="visually-hidden">Interaction detail</h1>
    <p class="tri-card__org">${escapeHtml(activity.title)}</p>
    <p class="meta">${escapeHtml(formatDisplayDate(activity.date))}</p>

    <div class="field">
      <label for="note-textarea">Notes</label>
      <textarea id="note-textarea" maxlength="1000">${escapeHtml(activity.notes)}</textarea>
      <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
      <p class="field__warning" id="note-warning" hidden></p>
    </div>

    <fieldset class="field">
      <legend>Promise</legend>
      <div class="field">
        <label for="promise-textarea">${escapeHtml(COPY.promiseFieldLabel)}</label>
        <textarea id="promise-textarea" maxlength="280">${escapeHtml(activity.promise)}</textarea>
        <p class="field__help">${escapeHtml(COPY.piiFieldHelper)}</p>
        <p class="field__warning" id="promise-warning" hidden></p>
      </div>
      <div class="field">
        <label for="promise-date">${escapeHtml(COPY.promiseDateFieldLabel)}</label>
        <input type="date" id="promise-date" value="${activity.promiseDueDate || ""}">
      </div>
      <div class="field" id="promise-status-wrap" ${hasPromise ? "" : "hidden"}>
        <label for="promise-status">Status</label>
        <select id="promise-status">
          <option value="open" ${activity.promiseStatus === "open" ? "selected" : ""}>Open</option>
          <option value="kept" ${activity.promiseStatus === "kept" ? "selected" : ""}>Kept</option>
          <option value="cleared" ${activity.promiseStatus === "cleared" ? "selected" : ""}>Cleared</option>
        </select>
      </div>
    </fieldset>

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

  const promiseTextarea = main.querySelector("#promise-textarea");
  const promiseWarning = main.querySelector("#promise-warning");
  const promiseDateInput = main.querySelector("#promise-date");
  const promiseStatusWrap = main.querySelector("#promise-status-wrap");
  const promiseStatusSelect = main.querySelector("#promise-status");

  promiseTextarea.addEventListener("blur", () => {
    const flagged = looksLikeStudentPII(promiseTextarea.value);
    promiseWarning.hidden = !flagged;
    promiseWarning.textContent = flagged ? COPY.piiSoftWarning : "";
  });
  // S7: the status control hides live the moment the text goes empty (never
  // wait for save to catch the inconsistency).
  promiseTextarea.addEventListener("input", () => {
    promiseStatusWrap.hidden = promiseTextarea.value.trim() === "";
  });

  main.querySelector("#note-save").addEventListener("click", async () => {
    const newNotes = textarea.value.trim();
    const coercedPromise = coercePromiseFields(
      promiseTextarea.value.trim(),
      promiseDateInput.value,
      promiseStatusSelect.value
    );

    const notesChanged = newNotes !== (activity.notes || "");
    const promiseChanged =
      coercedPromise.promise !== (activity.promise || "") ||
      coercedPromise.promiseDueDate !== (activity.promiseDueDate ?? null) ||
      coercedPromise.promiseStatus !== (activity.promiseStatus || "none");

    // Two targeted writes is fine: both are idempotent upserts on the same
    // record, order does not matter, both bump lastModified. Editing the
    // promise here recomputes the partner projection + INV-6 automatically
    // in the adapter; this view never touches the contact.
    await ctx.withLocalMutation(async () => {
      if (notesChanged) await ctx.store.updateActivityNote(activity.id, newNotes);
      if (promiseChanged) {
        await ctx.store.updateActivityPromise(
          activity.id,
          coercedPromise.promise,
          coercedPromise.promiseDueDate,
          coercedPromise.promiseStatus
        );
      }
    });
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
