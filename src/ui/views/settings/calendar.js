// Settings > Calendar (frontend-spec-v2.md section 8.1): the two .ics
// exports + alarm time + weekly reminder day, moved from more.js UNCHANGED
// in behavior.
import { WEEKDAY_OPTIONS } from "../../constants.js";
import { buildFollowUpsCalendar, buildWeeklyReminderCalendar, downloadICS } from "../../../store/icsBuilder.js";
import { backLinkHTML } from "./_shared.js";

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();

  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Calendar & reminders</h1>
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
  `;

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
}
