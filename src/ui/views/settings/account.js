// Settings > Account & sync (frontend-spec-v3.md section 3.4 + 5.6):
// profile header (username, no email on file), the sync pane (this device,
// other devices, sign out everywhere), and the data-protection block.
import { COPY } from "../../copy.js";
import { escapeHtml } from "../../dom.js";
import { backLinkHTML } from "./_shared.js";
import { confirmDialog } from "../../components/confirmDialog.js";

function relativeLabel(iso) {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.round(ms / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString();
}

export async function mount(main, ctx) {
  const account = await ctx.authStore.getSession();
  const syncStatus = await ctx.store.getSyncStatus();
  const initial = account && account.username ? account.username.trim().charAt(0).toUpperCase() : "?";

  // M2 fix (Frederick's v3 replacement gate, must-fix round): "Sign out of
  // all devices" cannot do what it says on the mock auth adapter (there is
  // only ever this one browser to sign out; MockAuthStore.signOut() ignores
  // its own scope argument, see that file's header). Rather than ship a
  // button that promises something it cannot deliver, hide it whenever the
  // live AuthStore is the mock, using the SAME duck-typed signal signIn.js
  // already relies on to tell mock from real (hasSeededData only exists on
  // MockAuthStore, never on SupabaseAuthStore). This device already has its
  // own honest "Sign out" button below, so nothing is lost by hiding this one.
  const isMockAuth = typeof ctx.authStore.hasSeededData === "function";

  main.innerHTML = `
    ${backLinkHTML()}
    <h1>Account & sync</h1>
    <div class="acct-profile">
      <span class="acct-profile__avatar" aria-hidden="true">${escapeHtml(initial)}</span>
      <div>
        <p class="acct-profile__username">${escapeHtml(account?.username || "")}</p>
        <p class="meta">${escapeHtml(COPY.accountNoEmailLine)}</p>
      </div>
    </div>

    <section aria-labelledby="acct-sync-heading">
      <h2 id="acct-sync-heading">${escapeHtml(COPY.accountSyncPaneHeading)}</h2>
      <dl class="card-info">
        <div class="card-info__row">
          <dt>${escapeHtml(COPY.accountThisDevice)}</dt>
          <dd>${escapeHtml(syncStatus.state === "synced" ? COPY.syncedLabel : COPY.syncingLabel)}, ${escapeHtml(relativeLabel(syncStatus.lastSyncedAt))}</dd>
        </div>
        <div class="card-info__row">
          <dt>${escapeHtml(COPY.accountOtherDevices)}</dt>
          <dd class="meta">${escapeHtml(COPY.accountOtherDevicesNote)}</dd>
        </div>
      </dl>
      ${isMockAuth ? "" : `<button type="button" class="btn btn--ghost" id="sign-out-all-btn">${escapeHtml(COPY.accountSignOutAllDevices)}</button>`}
    </section>

    <section aria-labelledby="acct-protection-heading">
      <h2 id="acct-protection-heading" class="visually-hidden">Data protection</h2>
      <p class="meta">${escapeHtml(COPY.accountDataProtection)}</p>
      <p class="meta">${escapeHtml(COPY.accountSharedDeviceNote)}</p>
    </section>

    <div class="btn-row" style="margin-top: var(--sp-6)">
      <button type="button" class="btn btn--ghost" id="sign-out-btn">${escapeHtml(COPY.signOutThisDevice)}</button>
    </div>
  `;

  main.querySelector("#sign-out-btn").addEventListener("click", async () => {
    await ctx.authStore.signOut("this-device");
  });
  main.querySelector("#sign-out-all-btn")?.addEventListener("click", async () => {
    const confirmed = await confirmDialog({
      title: COPY.accountSignOutAllConfirm,
      confirmLabel: COPY.accountSignOutAllDevices,
      cancelLabel: "Cancel",
    });
    if (!confirmed) return;
    await ctx.authStore.signOut("all-devices");
  });
}
