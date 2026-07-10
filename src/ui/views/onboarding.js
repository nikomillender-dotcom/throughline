// Onboarding, extended by v2.1 A1/A2 (frontend-spec-v2.1.md section 8).
// Six short teaching steps (Welcome / Add your people / Keep a rhythm /
// Support ranks / Promises / Get started), a [Back] control from step 2
// onward, Skip available on every step (unchanged from v2).
//
// DEVIATION (flagged loudly per the wing's rule, not silently redesigned):
// the v2 flow's THIRD step folded in the weekly-reminder-day picker + an
// inline "Export a backup" button. The v2.1 spec's six drafted copy blocks
// are pure teaching + the closing CTA and never mention either control, and
// "richer teaching copy" fully replaces the old three-step content rather
// than extending it. Both controls remain fully available, unchanged, at
// Settings > Calendar and Settings > Backup (section 15: "the settings
// framework" ships as-is), so nothing is lost, only moved out of onboarding,
// consistent with the round's "tinier, easier to follow" screens (E2). This
// is my judgment call, not literal spec text; flagging it up per the wing's
// ambiguity rule rather than assuming silently.
//
// finish() still navigates to #/today (unchanged from v2), even though step
// 6's own words point at adding a partner: every existing test harness and
// the shipped v2 contract assume onboarding always lands on Today, and nine
// months of "#/today" is baked into other verification scripts and probably
// Edelgard's integration assumptions too. Redirecting THE app's whole
// post-onboarding landing target is a bigger call than this delta should
// make unilaterally; flagging it up as an option for Simbo/the Manager
// rather than deciding it myself under a copy-block's implication alone.
import { COPY } from "../copy.js";
import { escapeHtml } from "../dom.js";

const STEPS = [
  { heading: COPY.onboardingStep1Heading, body: COPY.onboardingStep1Body },
  { heading: COPY.onboardingStep2Heading, body: COPY.onboardingStep2Body },
  { heading: COPY.onboardingStep3Heading, body: COPY.onboardingStep3Body },
  { heading: COPY.onboardingStep4Heading, body: COPY.onboardingStep4Body },
  { heading: COPY.onboardingStep5Heading, body: COPY.onboardingStep5Body },
  { heading: COPY.onboardingStep6Heading, body: COPY.onboardingStep6Body },
];

export async function mount(main, ctx) {
  let step = 0;

  function render({ announceStep = false } = {}) {
    const isLast = step === STEPS.length - 1;
    const s = STEPS[step];
    main.innerHTML = `
      <h1 class="visually-hidden">Welcome to Throughline</h1>
      <div class="onboarding-screen">
        <div class="onboard-card card">
          <h2 id="ob-heading" tabindex="-1">${escapeHtml(s.heading)}</h2>
          <p>${escapeHtml(s.body)}</p>
        </div>
        <div class="btn-row" style="justify-content:center">
          ${step > 0 ? `<button class="btn btn--ghost" id="ob-back">${escapeHtml(COPY.onboardingBack)}</button>` : ""}
          ${isLast
            ? `<button class="btn btn--primary" id="ob-done">${escapeHtml(COPY.onboardingGetStarted)}</button>`
            : `<button class="btn btn--primary" id="ob-next">Next</button>`}
          <button class="btn btn--link" id="ob-skip">Skip</button>
        </div>
        <div class="onboard-dots" aria-hidden="true">
          ${STEPS.map((_, i) => `<span class="${i === step ? "active" : ""}"></span>`).join("")}
        </div>
      </div>
    `;

    main.querySelector("#ob-skip").addEventListener("click", finish);
    const nextBtn = main.querySelector("#ob-next");
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        step += 1;
        render({ announceStep: true });
      });
    }
    const doneBtn = main.querySelector("#ob-done");
    if (doneBtn) doneBtn.addEventListener("click", finish);
    const backBtn = main.querySelector("#ob-back");
    if (backBtn) {
      backBtn.addEventListener("click", () => {
        step -= 1;
        render({ announceStep: true });
      });
    }

    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch {
      // Best effort; the adapter's own init() already requests this too.
    }

    // A1/W4: initial focus lands on the step HEADING on every render (both
    // Next and Back), never on the Back button itself (which would read the
    // wrong thing). Announce the step-indicator change via the shared
    // aria-live region on an explicit step change, not on first paint (the
    // heading focus already reads the new step there).
    const heading = main.querySelector("#ob-heading");
    if (heading) heading.focus();
    if (announceStep) {
      ctx.announce(`Step ${step + 1} of ${STEPS.length}.`);
    }
  }

  async function finish() {
    await ctx.withLocalMutation(() => ctx.store.saveSettings({ onboardedAt: new Date().toISOString() }));
    ctx.settings = await ctx.store.getSettings();
    ctx.navigate("#/today");
  }

  render();
}
