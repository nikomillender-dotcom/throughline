// Settings > Follow-up rhythm (frontend-spec-v2.md section 8.1): the four
// cadence-default number fields, moved from more.js UNCHANGED in behavior.
import { backLinkHTML } from "./_shared.js";

export async function mount(main, ctx) {
  const settings = await ctx.store.getSettings();

  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Follow-up rhythm</h1>
    ${["new", "warming", "established", "dormant"].map((s) => `
      <div class="field" style="max-width:220px">
        <label for="cadence-${s}">${s[0].toUpperCase()}${s.slice(1)}, starting point, change anytime</label>
        <input type="number" id="cadence-${s}" min="1" max="365" value="${settings.cadenceDefaults[s]}">
      </div>`).join("")}
  `;

  ["new", "warming", "established", "dormant"].forEach((s) => {
    main.querySelector(`#cadence-${s}`).addEventListener("change", async (e) => {
      const current = await ctx.store.getSettings();
      const cadenceDefaults = { ...current.cadenceDefaults, [s]: Number(e.target.value) || current.cadenceDefaults[s] };
      await ctx.withLocalMutation(() => ctx.store.saveSettings({ cadenceDefaults }));
    });
  });
}
