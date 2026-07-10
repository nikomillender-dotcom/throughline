import { COPY } from "../copy.js";
import { WEEKDAY_OPTIONS } from "../constants.js";
import { buildWeeklyReminderCalendar, downloadICS } from "../../store/icsBuilder.js";
import { escapeHtml } from "../dom.js";

export async function mount(main, ctx) {
  let step = 0;
  const settings = await ctx.store.getSettings();
  let reviewDay = settings.reviewDay || "MO";

  function render() {
    main.innerHTML = `
      <h1 class="visually-hidden">Welcome to Throughline</h1>
      <div class="onboarding-screen">
        <div class="onboard-card card">
          ${stepBody()}
        </div>
        <div class="btn-row" style="justify-content:center">
          ${step < 2 ? `<button class="btn btn--primary" id="ob-next">Next</button>` : `<button class="btn btn--primary" id="ob-done">Get started</button>`}
          <button class="btn btn--link" id="ob-skip">Skip</button>
        </div>
        <div class="onboard-dots" aria-hidden="true">
          ${[0, 1, 2].map((i) => `<span class="${i === step ? "active" : ""}"></span>`).join("")}
        </div>
      </div>
    `;
    main.querySelector("#ob-skip").addEventListener("click", finish);
    if (step < 2) {
      main.querySelector("#ob-next").addEventListener("click", () => { step += 1; render(); });
    } else {
      main.querySelector("#ob-done").addEventListener("click", finish);
      const setReminderBtn = main.querySelector("#ob-set-reminder");
      const dayPicker = main.querySelector("#ob-review-day");
      if (dayPicker) {
        dayPicker.addEventListener("change", (e) => { reviewDay = e.target.value; });
      }
      if (setReminderBtn) {
        setReminderBtn.addEventListener("click", async () => {
          await ctx.withLocalMutation(() => ctx.store.saveSettings({ reviewDay }));
          const s = await ctx.store.getSettings();
          downloadICS("throughline-weekly-reminder.ics", buildWeeklyReminderCalendar(s));
          ctx.announce("Weekly reminder saved and downloaded.");
        });
      }
      const backupBtn = main.querySelector("#ob-backup");
      if (backupBtn) {
        backupBtn.addEventListener("click", async () => {
          const file = await ctx.withLocalMutation(() => ctx.store.exportAll());
          const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `throughline-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          ctx.announce("Backup exported.");
        });
      }
      try {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      } catch { /* best effort */ }
    }
    const h1 = main.querySelector("h1");
    if (h1) { h1.setAttribute("tabindex", "-1"); }
    const heading = main.querySelector(".onboard-card h2");
    if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus(); }
  }

  function stepBody() {
    if (step === 0) {
      return `<h2>Welcome to Throughline</h2><p>${escapeHtml(COPY.onboarding1)}</p>`;
    }
    if (step === 1) {
      return `<h2>Just organizations and contacts</h2><p>${escapeHtml(COPY.onboarding2)}</p>`;
    }
    const installHint = ctx.isStandalone()
      ? ""
      : `<p class="meta">${escapeHtml(COPY.pwaIOSInstallHint)}</p>`;
    return `
      <h2>Back it up</h2>
      <p>${escapeHtml(COPY.onboarding3)}</p>
      <div class="field" style="text-align:left; max-width:280px; margin:0 auto var(--sp-3) auto;">
        <label for="ob-review-day">Weekly reminder day</label>
        <select id="ob-review-day">
          ${WEEKDAY_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === reviewDay ? "selected" : ""}>${o.label}</option>`).join("")}
        </select>
      </div>
      <div class="btn-row" style="justify-content:center; margin-bottom: var(--sp-3)">
        <button class="btn btn--tonal" id="ob-set-reminder">${escapeHtml(COPY.onboarding3Button)}</button>
        <button class="btn btn--tonal" id="ob-backup">Export a backup</button>
      </div>
      ${installHint}
    `;
  }

  async function finish() {
    await ctx.withLocalMutation(() => ctx.store.saveSettings({ onboardedAt: new Date().toISOString() }));
    ctx.settings = await ctx.store.getSettings();
    ctx.navigate("#/today");
  }

  render();
}
