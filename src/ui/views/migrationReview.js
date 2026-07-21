// The tinder-style migration match review (frontend-spec-v3.md section 4 +
// N4). Runs when a device's local data needs reconciling against an
// account that already has data. Lysithea's lane is THIS review UI; the
// actual candidate detection and the real merge-on-Yes execution belong to
// Edelgard's integration seam (backend `merge_duplicate_contact`, per
// integration-overview-v3.md section 5 step 4) in production. This build
// wires a small, honestly-labeled MOCK detector (src/store/migrationMock.js)
// and a mock merge helper (localStorageDataStore.js#mergeDuplicateContact)
// so this screen is real and fully verifiable end to end against a mocked
// contract, never against Hubert's live backend.
//
// Route: #/migration-review. The merge-result-shaped payload rides on
// ctx.pendingMigration (set by app.js right before navigating here; see the
// app.js comment at that call site for why a route param was not used).
import { COPY } from "../copy.js";
import { escapeHtml, prefersReducedMotion } from "../dom.js";
import { saveReferenceSnapshot } from "../../store/migrationMock.js";

export async function mount(main, ctx) {
  const merge = ctx.pendingMigration;
  if (!merge) {
    // Nothing pending (a direct hash visit, a reload mid-flow): just move on.
    ctx.navigate("#/today");
    return;
  }

  const state = {
    duplicates: [...merge.possibleDuplicates],
    needsDateFix: [...merge.needsDateFix],
    cardIndex: 0,
    totalDuplicates: merge.possibleDuplicates.length,
    reviewing: false,
  };

  // SF-A fix (Frederick's v3 checkpoint): attached ONCE here, outside
  // renderCard, never per-card. The old code called
  // `main.addEventListener("keydown", ...)` INSIDE renderCard, and `main`
  // itself persists across every card (only its innerHTML is replaced), so
  // a fresh listener accumulated on every single card render, each closing
  // over the PRIOR card's already-detached noBtn/yesBtn. Frederick's own
  // headless-Chrome probe reproduced this: 3 ArrowRight presses fired
  // decide() 6 times. This handler instead reads the CURRENT card's
  // buttons live, by id, at event time, so there is never a stale closure
  // to re-fire, and it is removed on unmount (below) so navigating away
  // from this route can never leave a dangling listener on `main` either.
  function onMigrationKeydown(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const noBtn = main.querySelector("#migration-no");
    const yesBtn = main.querySelector("#migration-yes");
    if (!noBtn || !yesBtn) return; // not on a card screen right now; no-op
    e.preventDefault();
    if (e.key === "ArrowLeft") noBtn.click();
    else yesBtn.click();
  }
  main.addEventListener("keydown", onMigrationKeydown);

  renderSummary();

  function finishIfDone() {
    if (state.duplicates.length === 0 && state.needsDateFix.length === 0) {
      renderComplete();
    }
  }

  function renderSummary() {
    main.innerHTML = `
      <h1>${escapeHtml(COPY.migrationSummaryHeading)}</h1>
      <p class="meta">${escapeHtml(COPY.migrationSummaryReassurance)}</p>
      <ul class="migration-summary">
        <li><span class="migration-summary__count">${merge.added.length}</span> ${escapeHtml(COPY.migrationBucketAdded)}</li>
        <li><span class="migration-summary__count">${merge.newer.length}</span> ${escapeHtml(COPY.migrationBucketNewer)}</li>
        <li><span class="migration-summary__count">${merge.possibleDuplicates.length}</span> ${escapeHtml(COPY.migrationBucketDuplicates)}</li>
        <li><span class="migration-summary__count">${merge.needsDateFix.length}</span> ${escapeHtml(COPY.migrationBucketNeedsDate)}</li>
      </ul>
      <div class="btn-row">
        ${(merge.possibleDuplicates.length > 0 || merge.needsDateFix.length > 0)
          ? `<button type="button" class="btn btn--primary" id="review-start">${escapeHtml(COPY.migrationSummaryReview)}</button>`
          : `<button type="button" class="btn btn--primary" id="review-skip">${escapeHtml(COPY.migrationSummarySkip)}</button>`}
      </div>
    `;
    main.querySelector("#review-start")?.addEventListener("click", () => {
      state.reviewing = true;
      if (state.duplicates.length > 0) renderCard();
      else renderDateFixList();
    });
    main.querySelector("#review-skip")?.addEventListener("click", () => renderComplete());
  }

  // N-b fix (Frederick's v3 checkpoint): announces the NEXT candidate's
  // name too, not just the ordinal + decision, so a screen-reader user
  // hears who they're about to review without navigating to find out.
  function announceCard(decision, next) {
    const region = document.getElementById("live-region");
    if (!region) return;
    const total = state.totalDuplicates;
    const doneCount = total - state.duplicates.length;
    let msg = COPY.migrationDecisionAnnounce(doneCount, total, decision);
    if (next) msg += ` ${COPY.migrationNextCandidate(next.localLabel)}`;
    region.textContent = "";
    window.setTimeout(() => { region.textContent = msg; }, 30);
  }

  function renderCard() {
    if (state.duplicates.length === 0) {
      if (state.needsDateFix.length > 0) return renderDateFixList();
      return finishIfDone();
    }
    const candidate = state.duplicates[0];
    const total = state.totalDuplicates;
    const doneCount = total - state.duplicates.length;
    const reduced = prefersReducedMotion();

    main.innerHTML = `
      <h1 class="visually-hidden">Review possible duplicate partners</h1>
      <p class="meta migration-card__count">${escapeHtml(COPY.migrationCardCount(doneCount + 1, total))}</p>
      <div class="migration-card${reduced ? "" : " migration-card--animated"}" id="migration-card">
        <p class="migration-card__name">${escapeHtml(candidate.localLabel)}</p>
        <p class="meta">${escapeHtml(COPY.migrationOnThisDevice(candidate.localCount ?? "?"))}<br>${escapeHtml(COPY.migrationAlreadyInAccount(candidate.referenceCount ?? "?"))}</p>
        <p class="migration-card__question">${escapeHtml(COPY.migrationQuestion)}</p>
      </div>
      <div class="btn-row migration-card__actions">
        <button type="button" class="btn btn--ghost" id="migration-no" style="flex:1">${escapeHtml(COPY.migrationNo)}</button>
        <button type="button" class="btn btn--primary" id="migration-yes" style="flex:1">${escapeHtml(COPY.migrationYes)}</button>
      </div>
      <p class="meta migration-card__footer">${escapeHtml(COPY.migrationFooter)}</p>
    `;

    const noBtn = main.querySelector("#migration-no");
    const yesBtn = main.querySelector("#migration-yes");

    async function decide(isYes) {
      state.duplicates.shift();
      if (isYes) {
        try {
          await ctx.withLocalMutation(() => ctx.store.mergeDuplicateContact(candidate.localId, candidate.referenceId));
        } catch {
          // A merge failure leaves BOTH records intact (never a lost record);
          // treat it the same as "No" from the user's point of view.
        }
      }
      announceCard(isYes ? "merged" : "kept both", state.duplicates[0]);
      renderCard();
    }

    noBtn.addEventListener("click", () => decide(false));
    yesBtn.addEventListener("click", () => decide(true));

    // N4: arrow keys are a BONUS, never the only path; both are real buttons
    // already. The keydown LISTENER itself lives at mount level now
    // (onMigrationKeydown, above), attached once; nothing to wire per card.

    yesBtn.focus();
  }

  function renderDateFixList() {
    if (state.needsDateFix.length === 0) return finishIfDone();
    main.innerHTML = `
      <h1>${escapeHtml(COPY.migrationBucketNeedsDate)}</h1>
      <p class="meta">${escapeHtml(COPY.migrationDateFixHelp)}</p>
      <ul class="migration-datefix-list" id="datefix-list">
        ${state.needsDateFix.map((item) => `
          <li class="migration-datefix-row" data-id="${item.id}">
            <span>${escapeHtml(item.label)}</span>
            <input type="date" aria-label="Next follow-up date for ${escapeHtml(item.label)}" data-datefix-input="${item.id}">
            <button type="button" class="btn btn--tonal btn--small" data-datefix-save="${item.id}">${escapeHtml(COPY.migrationDateFixSave)}</button>
          </li>`).join("")}
      </ul>
    `;
    main.querySelectorAll("[data-datefix-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.datefixSave;
        const input = main.querySelector(`[data-datefix-input="${id}"]`);
        if (!input.value) { input.focus(); return; }
        const contact = await ctx.store.getContact(id);
        if (contact) {
          await ctx.withLocalMutation(() => ctx.store.saveContact({ ...contact, nextFollowUpDate: input.value }));
        }
        state.needsDateFix = state.needsDateFix.filter((f) => f.id !== id);
        const row = main.querySelector(`.migration-datefix-row[data-id="${id}"]`);
        row?.remove();
        if (state.needsDateFix.length === 0) finishIfDone();
      });
    });
  }

  async function renderComplete() {
    main.innerHTML = `
      <div class="empty-state empty-state--centered">
        <h1>${escapeHtml(COPY.migrationComplete)}</h1>
        <div class="btn-row" style="justify-content:center; margin-top: var(--sp-3)">
          <button type="button" class="btn btn--primary" id="migration-continue">${escapeHtml(COPY.migrationContinue)}</button>
        </div>
      </div>
    `;
    // A fresh baseline now that the review is resolved, so the NEXT sign-in
    // only surfaces genuinely new changes, not the same reviewed set again.
    const account = await ctx.authStore.getSession();
    if (account) {
      const [contacts, archived] = await Promise.all([
        ctx.store.listContacts({ status: "active" }),
        ctx.store.listContacts({ status: "archived" }),
      ]);
      saveReferenceSnapshot(account.username, [...contacts, ...archived]);
    }
    main.querySelector("#migration-continue").addEventListener("click", () => {
      ctx.pendingMigration = null;
      ctx.navigate("#/today");
    });
    main.querySelector("#migration-continue").focus();
  }

  // SF-A's other half: the composition root's router already supports a
  // per-view unmount hook (app.js's `currentUnmount`, called before every
  // route change) precisely for cases like this one. Returning it here
  // means a navigation AWAY from #/migration-review removes
  // onMigrationKeydown too, so no listener is ever left on `main` past
  // this screen's own lifetime.
  return () => main.removeEventListener("keydown", onMigrationKeydown);
}
