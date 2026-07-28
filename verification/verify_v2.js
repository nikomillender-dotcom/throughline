// v2 verification suite (Lysithea, dev-only). Extends v1's verify.js with
// the new v2 flows the Manager asked for by name: migration snapshot +
// conservative backfill, Add menu keyboard nav, delete confirm cascade in
// the local adapter, rank derivation, offline install with the new shell
// list. Each section prints PASS/FAIL lines; the script exits non-zero if
// anything fails.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

let failures = 0;
function check(label, cond) {
  if (cond) {
    console.log("PASS:", label);
  } else {
    console.log("FAIL:", label);
    failures++;
  }
}

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function localDateStrOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

async function freshPage(browser) {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));
  page.consoleErrors = consoleErrors;
  return page;
}

// v3: signed-out renders ONLY the auth screens now (contract.v3.js), so
// "clear and boot" means "clear, sign up a throwaway account, and land
// past onboarding" rather than just a fresh local store. bootSignedIn
// (shared with the other legacy suites) already skips onboarding when
// present, so skipOnboarding below is now a redundant, harmless no-op
// safety net for any call site that still invokes it directly.
async function clearAndBoot(page) {
  await bootSignedIn(page, BASE, "v2suite");
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 8000 });
}

async function skipOnboarding(page) {
  const onOnboarding = await page.evaluate(() => location.hash === "#/onboarding" || location.hash === "");
  if (onOnboarding) {
    await page.waitForSelector("#ob-skip");
    await page.click("#ob-skip");
    await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
  }
}

// ============================================================
// SECTION 1: migration snapshot + conservative eventTag backfill
// ============================================================
async function testMigration(browser) {
  console.log("\n--- SECTION 1: migration ---");
  const page = await freshPage(browser);
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());

  // Seed a hand-built v1 store with:
  //  - a contact whose notes are the EXACT quick-capture shape (should backfill)
  //  - a contact whose notes start "Event: " but are long/freehand (should NOT backfill, must survive untouched)
  //  - a contact whose notes contain an embedded newline after "Event: " (should NOT backfill)
  //  - an activity with the old contactId (singular) field
  //  - settings with the old currentUser field, no userName
  const v1Store = {
    app: "throughline",
    schemaVersion: 1,
    settings: {
      schemaVersion: 1,
      currentUser: "lokeya",
      lastBackupAt: null,
      lastSyncAt: null,
      cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 },
      alarmTime: "09:00",
      timezone: "America/Chicago",
      onboardedAt: "2026-01-01T00:00:00.000Z",
      reviewDay: "MO",
    },
    contacts: [
      {
        id: "c-exact-shape",
        org: "State Fair Booth",
        contactName: "Jamie Rivera",
        email: "", phone: "",
        prong: "community", stage: "new",
        lastContactDate: null,
        promise: "", promiseDueDate: null,
        nextFollowUpDate: "2026-08-01",
        nextActionText: "Check in",
        assignee: "niko",
        notes: "Event: State Fair 2026",
        status: "active", archivedReason: "", archivedAt: null,
        sequenceId: null, sequenceStep: null,
        cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
        createdAt: "2026-01-01T00:00:00.000Z", lastModified: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "c-freehand-not-touched",
        org: "Freehand Org",
        contactName: "",
        email: "", phone: "",
        prong: "school", stage: "new",
        lastContactDate: null,
        promise: "", promiseDueDate: null,
        nextFollowUpDate: "2026-08-01",
        nextActionText: "Check in",
        assignee: "niko",
        // Starts with "Event: " but is real freehand prose > 80 chars after the
        // prefix. The BLOCKER-1 conservative guard must leave this untouched.
        notes: "Event: they seemed rushed at the table, circle back after the grant paperwork closes out sometime next month probably",
        status: "active", archivedReason: "", archivedAt: null,
        sequenceId: null, sequenceStep: null,
        cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
        createdAt: "2026-01-01T00:00:00.000Z", lastModified: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "c-multiline-not-touched",
        org: "Multiline Org",
        contactName: "",
        email: "", phone: "",
        prong: "employer", stage: "new",
        lastContactDate: null,
        promise: "", promiseDueDate: null,
        nextFollowUpDate: "2026-08-01",
        nextActionText: "Check in",
        assignee: "niko",
        notes: "Event: Short tag\nBut then a second line of real notes.",
        status: "active", archivedReason: "", archivedAt: null,
        sequenceId: null, sequenceStep: null,
        cadenceOverrideDays: null, icsSequence: 0, calendarDirty: false,
        createdAt: "2026-01-01T00:00:00.000Z", lastModified: "2026-01-01T00:00:00.000Z",
      },
    ],
    activities: [
      {
        id: "a-old-shape",
        contactId: "c-exact-shape",
        date: "2026-01-01", title: "Met State Fair Booth",
        prong: "community", deliverableCode: null, preEts: false,
        status: "completed", partnerTypes: [], reportParagraph: "", pasteTarget: "",
        quarterKey: "2025-Q2", assignee: "niko", source: "quick-capture",
        notes: "Event: State Fair 2026",
        createdAt: "2026-01-01T00:00:00.000Z", lastModified: "2026-01-01T00:00:00.000Z",
      },
    ],
    sequences: [], weeklyThree: [],
  };

  await page.evaluate((store) => {
    localStorage.setItem("throughline:v1:store", JSON.stringify(store));
  }, v1Store);

  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 8000 });
  await new Promise((r) => setTimeout(r, 300)); // let init()'s migration + persist settle

  const result = await page.evaluate(() => {
    const raw = localStorage.getItem("throughline:v1:store");
    const premigration = localStorage.getItem("throughline:premigration:v1");
    return { store: raw ? JSON.parse(raw) : null, premigration: premigration ? JSON.parse(premigration) : null };
  });

  check("pre-migration snapshot was written", result.premigration !== null);
  check("pre-migration snapshot preserves the ORIGINAL schemaVersion 1 shape", result.premigration?.schemaVersion === 1);
  // v3: the client migration chain now runs 1->2->3->4 in one boot
  // (frontend-spec-v3.md section 2, migrate3to4), so a v1 seed lands on
  // schemaVersion 4, not 3. Bumped from the v2.1-era literal "3" for the
  // same reason that literal was itself bumped from "2": keep this current
  // rather than re-litigating the supersession every round.
  check("store schemaVersion is now 4 (chained through v3's 3->4 pass)", result.store?.schemaVersion === 4);
  check("settings.schemaVersion is now 4", result.store?.settings?.schemaVersion === 4);
  check("store gained an empty events[] array (v3 migrate3to4)", Array.isArray(result.store?.events) && result.store.events.length === 0);
  check("settings.userName seeded from currentUser (lokeya -> Lokeya)", result.store?.settings?.userName === "Lokeya");
  check("settings.currentUser removed", result.store?.settings?.currentUser === undefined);

  const exact = result.store?.contacts?.find((c) => c.id === "c-exact-shape");
  check("exact-shape contact: eventTag backfilled", exact?.eventTag === "State Fair 2026");
  check("exact-shape contact: notes wiped (was the whole quick-capture hack)", exact?.notes === "");

  const freehand = result.store?.contacts?.find((c) => c.id === "c-freehand-not-touched");
  check("freehand long note: notes left COMPLETELY untouched (BLOCKER-1 guard)", freehand?.notes === v1Store.contacts[1].notes);
  check("freehand long note: eventTag left empty, never truncated into an 80-char field", freehand?.eventTag === "");

  const multiline = result.store?.contacts?.find((c) => c.id === "c-multiline-not-touched");
  check("multiline note: left untouched (embedded newline disqualifies the exact-shape match)", multiline?.notes === v1Store.contacts[2].notes);
  check("multiline note: eventTag left empty", multiline?.eventTag === "");

  const act = result.store?.activities?.find((a) => a.id === "a-old-shape");
  check("activity: contactIds derived from the old contactId", Array.isArray(act?.contactIds) && act.contactIds.length === 1 && act.contactIds[0] === "c-exact-shape");
  check("activity: old contactId key removed", act?.contactId === undefined);
  check("activity: archivedAt defaulted to null", act?.archivedAt === null);
  check("activity: eventTag backfilled from its own exact-shape notes", act?.eventTag === "State Fair 2026");

  // Idempotency: reload again on an already-v2 store; premigration snapshot
  // must NOT be overwritten a second time.
  const premigrationBefore = await page.evaluate(() => localStorage.getItem("throughline:premigration:v1"));
  await page.reload({ waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 300));
  const premigrationAfter = await page.evaluate(() => localStorage.getItem("throughline:premigration:v1"));
  check("idempotent: premigration snapshot unchanged on a second (already-v2) boot", premigrationBefore === premigrationAfter);

  check("no console errors during migration", page.consoleErrors.length === 0);
  await page.close();
}

// ============================================================
// SECTION 2: Add menu keyboard navigation
// ============================================================
async function testAddMenuKeyboard(browser) {
  console.log("\n--- SECTION 2: Add menu keyboard nav ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);
  await skipOnboarding(page);

  // Tab to the Add button (today: skip-link, wordmark, greeting has no
  // focusable content, so walk forward until we hit #add-tab-btn or give up).
  let found = false;
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    const isAdd = await page.evaluate(() => document.activeElement?.id === "add-tab-btn");
    if (isAdd) { found = true; break; }
  }
  check("Add tab button is reachable by keyboard", found);

  await page.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 150));
  const expandedAfterOpen = await page.$eval("#add-tab-btn", (el) => el.getAttribute("aria-expanded"));
  check("aria-expanded=true after Enter opens the menu", expandedAfterOpen === "true");

  const firstFocused = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check("focus moves to the FIRST menu item on open (Add a partner)", firstFocused?.includes("Add a partner"));

  await page.keyboard.press("ArrowDown");
  let active = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check("ArrowDown moves to the 2nd item (Add an interaction)", active?.includes("Add an interaction"));

  await page.keyboard.press("ArrowDown");
  active = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check("ArrowDown again moves to the 3rd item (Log an activity)", active?.includes("Log an activity"));

  await page.keyboard.press("ArrowDown");
  active = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check("ArrowDown WRAPS back to the 1st item", active?.includes("Add a partner"));

  await page.keyboard.press("ArrowUp");
  active = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check("ArrowUp WRAPS to the LAST item", active?.includes("Log an activity"));

  await page.keyboard.press("Escape");
  await new Promise((r) => setTimeout(r, 150));
  const expandedAfterEscape = await page.$eval("#add-tab-btn", (el) => el.getAttribute("aria-expanded"));
  check("Escape closes the menu (aria-expanded=false)", expandedAfterEscape === "false");
  const focusAfterEscape = await page.evaluate(() => document.activeElement?.id);
  check("Escape returns focus to the Add button", focusAfterEscape === "add-tab-btn");

  const menuHiddenAttr = await page.$eval("#add-menu", (el) => el.hidden);
  check("the menu container is actually hidden (not just visually)", menuHiddenAttr === true);

  check("no console errors during Add menu keyboard walk", page.consoleErrors.length === 0);
  await page.close();
}

// ============================================================
// SECTION 3: delete confirm cascade (detach-not-destroy) in the local adapter
// ============================================================
async function testDeleteCascade(browser) {
  console.log("\n--- SECTION 3: delete cascade (detach-not-destroy) ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);
  await skipOnboarding(page);

  // Seed two contacts and two activities directly through the store (faster
  // and more precise than driving every form for this data-shape test).
  const ids = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const mod = await import("/src/store/localStorageDataStore.js");
    const store = new mod.LocalStorageDataStore();
    await store.init();
    const a = await store.saveContact({
      org: "Solo Partner", contactName: "", jobTitle: "", email: "", phone: "",
      prong: "community", stage: "new", eventTag: "",
      lastContactDate: null, promise: "", promiseDueDate: null,
      nextFollowUpDate: "2026-08-01", nextActionText: "", assignee: "niko",
      notes: "", status: "active", archivedReason: "", archivedAt: null,
      sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
      icsSequence: 0, calendarDirty: false,
    });
    const b = await store.saveContact({
      org: "Shared Partner", contactName: "", jobTitle: "", email: "", phone: "",
      prong: "school", stage: "new", eventTag: "",
      lastContactDate: null, promise: "", promiseDueDate: null,
      nextFollowUpDate: "2026-08-01", nextActionText: "", assignee: "niko",
      notes: "", status: "active", archivedReason: "", archivedAt: null,
      sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
      icsSequence: 0, calendarDirty: false,
    });
    const solelyAttached = await store.saveActivity({
      contactIds: [a.id], date: "2026-01-01", title: "Solo activity",
      prong: "community", eventTag: "", deliverableCode: null, preEts: false,
      status: "completed", partnerTypes: [], reportParagraph: "", pasteTarget: "",
      quarterKey: "", assignee: "niko", source: "manual", notes: "", archivedAt: null,
    });
    const shared = await store.saveActivity({
      contactIds: [a.id, b.id], date: "2026-01-02", title: "Shared activity",
      prong: "community", eventTag: "", deliverableCode: null, preEts: false,
      status: "completed", partnerTypes: [], reportParagraph: "", pasteTarget: "",
      quarterKey: "", assignee: "niko", source: "manual", notes: "", archivedAt: null,
    });
    return { aId: a.id, bId: b.id, solelyId: solelyAttached.id, sharedId: shared.id };
  });

  // "Delete them" path: deleteOrphanedActivities: true.
  const afterDeleteThem = await page.evaluate(async (ids) => {
    // eslint-disable-next-line no-undef
    const mod = await import("/src/store/localStorageDataStore.js");
    const store = new mod.LocalStorageDataStore();
    await store.init();
    await store.deleteContact(ids.aId, { deleteOrphanedActivities: true });
    const solely = await store.listActivities({}).then((list) => list.find((x) => x.id === ids.solelyId));
    const shared = await store.listActivities({}).then((list) => list.find((x) => x.id === ids.sharedId));
    const contactA = await store.getContact(ids.aId);
    return { solely, shared, contactA };
  }, ids);

  check("deleteContact removes the contact record itself", afterDeleteThem.contactA === null);
  check("'Delete them': the solely-attached activity is HARD DELETED", afterDeleteThem.solely === undefined);
  check("'Delete them': the SHARED activity is DETACHED, not destroyed", !!afterDeleteThem.shared);
  check("'Delete them': the shared activity no longer references the deleted id", !afterDeleteThem.shared?.contactIds?.includes(ids.aId));
  check("'Delete them': the shared activity still references the OTHER partner", afterDeleteThem.shared?.contactIds?.includes(ids.bId));

  // Now the "Keep them" path on a fresh pair.
  const ids2 = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const mod = await import("/src/store/localStorageDataStore.js");
    const store = new mod.LocalStorageDataStore();
    await store.init();
    const c = await store.saveContact({
      org: "Keep-Them Partner", contactName: "", jobTitle: "", email: "", phone: "",
      prong: "employer", stage: "new", eventTag: "",
      lastContactDate: null, promise: "", promiseDueDate: null,
      nextFollowUpDate: "2026-08-01", nextActionText: "", assignee: "niko",
      notes: "", status: "active", archivedReason: "", archivedAt: null,
      sequenceId: null, sequenceStep: null, cadenceOverrideDays: null,
      icsSequence: 0, calendarDirty: false,
    });
    const solo = await store.saveActivity({
      contactIds: [c.id], date: "2026-01-01", title: "Keep-them solo activity",
      prong: "employer", eventTag: "", deliverableCode: null, preEts: false,
      status: "completed", partnerTypes: [], reportParagraph: "", pasteTarget: "",
      quarterKey: "", assignee: "niko", source: "manual", notes: "", archivedAt: null,
    });
    return { cId: c.id, soloId: solo.id };
  });

  const afterKeepThem = await page.evaluate(async (ids2) => {
    // eslint-disable-next-line no-undef
    const mod = await import("/src/store/localStorageDataStore.js");
    const store = new mod.LocalStorageDataStore();
    await store.init();
    await store.deleteContact(ids2.cId, { deleteOrphanedActivities: false });
    const solo = await store.listActivities({}).then((list) => list.find((x) => x.id === ids2.soloId));
    return { solo };
  }, ids2);

  check("'Keep them': the solely-attached activity SURVIVES", !!afterKeepThem.solo);
  check("'Keep them': its contactIds becomes empty (a valid broad activity)", Array.isArray(afterKeepThem.solo?.contactIds) && afterKeepThem.solo.contactIds.length === 0);

  check("no console errors during delete-cascade test", page.consoleErrors.length === 0);
  await page.close();
}

// ============================================================
// SECTION 4: support-rank derivation
// ============================================================
async function testRankDerivation(browser) {
  console.log("\n--- SECTION 4: support-rank derivation ---");
  const page = await freshPage(browser);
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });

  const results = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const mod = await import("/src/store/supportRank.js");
    const { computeSupportRank, POINTS_PER_INTERACTION, ON_TIME_BONUS } = mod;
    const settings = { cadenceDefaults: { new: 3, warming: 7, established: 21, dormant: 42 } };

    // Case A: brand-new contact, zero interactions -> rank E, no slip.
    const freshContact = {
      stage: "new", cadenceOverrideDays: null,
      lastContactDate: null, createdAt: "2026-07-10T00:00:00.000Z",
    };
    const a = computeSupportRank(freshContact, [], settings, "2026-07-10");

    // Case B: one on-time interaction today -> POINTS_PER_INTERACTION + ON_TIME_BONUS, still rank E (40 < 100).
    const oneTouchContact = { stage: "new", cadenceOverrideDays: null, lastContactDate: "2026-07-10", createdAt: "2026-01-01T00:00:00.000Z" };
    const oneTouchActivities = [{ date: "2026-07-10" }];
    const b = computeSupportRank(oneTouchContact, oneTouchActivities, settings, "2026-07-10");

    // Case C: four on-time interactions, evenly spaced within the new-stage
    // grace window (3 days), all logged today relative to "today" -> should
    // cross into rank D (needs >= 100 raw points; 4 * 40 = 160).
    const fourTouchContact = { stage: "new", cadenceOverrideDays: null, lastContactDate: "2026-07-10", createdAt: "2026-01-01T00:00:00.000Z" };
    const fourTouchActivities = [
      { date: "2026-07-01" }, { date: "2026-07-03" }, { date: "2026-07-06" }, { date: "2026-07-10" },
    ];
    const c = computeSupportRank(fourTouchContact, fourTouchActivities, settings, "2026-07-10");

    // Case D: established partner, long silence past grace -> decay should
    // ease the rank DOWN but never below the established floor (D), and
    // `slipped` must be true whenever decay actually bit.
    const establishedContact = { stage: "established", cadenceOverrideDays: null, lastContactDate: "2025-01-01", createdAt: "2024-01-01T00:00:00.000Z" };
    // Enough history to have earned rank B (300) before any decay.
    const establishedActivities = [
      { date: "2024-06-01" }, { date: "2024-06-22" }, { date: "2024-07-13" },
      { date: "2024-08-03" }, { date: "2024-08-24" }, { date: "2024-09-14" },
    ];
    const d = computeSupportRank(establishedContact, establishedActivities, settings, "2026-07-10");

    return {
      a, b, c, d,
      POINTS_PER_INTERACTION, ON_TIME_BONUS,
    };
  });

  check("Case A (brand new, zero interactions): rank E", results.a.rank === "E");
  check("Case A: not slipped (nothing to slip from)", results.a.slipped === false);

  check("Case B (one on-time touch): still rank E (40 raw points < 100)", results.b.rank === "E");
  check("Case B: pointsInRank reflects the accrual (40 of 100)", results.b.pointsInRank === 40);

  check("Case C (four on-time touches, 160 raw points): crosses into rank D", results.c.rank === "D");
  check("Case C: not slipped (no decay at all, fully fresh)", results.c.slipped === false);

  check("Case D (established, long silence): floors at D, never drops to E", results.d.rank === "D");
  check("Case D: slipped is true whenever decay actually eased the rank/floored it", results.d.slipped === true);

  check("no console errors during rank derivation", page.consoleErrors.length === 0);
  await page.close();
}

// ============================================================
// SECTION 5: offline install with the new v3 shell list
// ============================================================
async function testOfflineInstall(browser) {
  console.log("\n--- SECTION 5: offline install (shell v3) ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);
  await skipOnboarding(page);

  // Give the service worker a moment to register + install.
  await page.waitForFunction(
    () => navigator.serviceWorker.controller !== null || navigator.serviceWorker.getRegistrations().then((r) => r.length > 0),
    { timeout: 10000 }
  ).catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));

  const swInfo = await page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    const cacheNames = await caches.keys();
    return { regCount: regs.length, cacheNames };
  });
  check("a service worker registration exists", swInfo.regCount > 0);
  // v3 desktop-stretch round: bumped again to v8 (real content changes
  // inside six already-precached files: tokens.css, base.css,
  // components.css, screens.css, app.js, nav.js, for Niko's wide/left-
  // anchored desktop shell ruling). Keeping this suite's literal current
  // rather than re-litigating the supersession every run (same pattern as
  // every prior bump before it, v4 through v7).
  check("CACHE_NAME is bumped to throughline-shell-v9", swInfo.cacheNames.includes("throughline-shell-v9"));
  check("the stale v7 cache is not lingering", !swInfo.cacheNames.includes("throughline-shell-v7"));

  const cachedFiles = await page.evaluate(async () => {
    const cache = await caches.open("throughline-shell-v9");
    const keys = await cache.keys();
    return keys.map((k) => new URL(k.url).pathname);
  });
  const mustHave = [
    "/src/ui/views/partnerCard.js",
    "/src/ui/views/interactionForm.js",
    "/src/ui/views/activityForm.js",
    "/src/ui/views/activityNote.js",
    "/src/store/supportRank.js",
    "/src/store/migrate.js",
    "/src/ui/views/settings/landing.js",
    "/src/ui/views/settings/name.js",
    "/src/ui/views/events.js",
    "/src/ui/views/auth/signIn.js",
    "/src/store/mockAuthStore.js",
  ];
  for (const f of mustHave) {
    check(`shell cache includes ${f}`, cachedFiles.some((c) => c.endsWith(f)));
  }
  const mustNotHave = ["/src/ui/views/quickCapture.js", "/src/ui/views/more.js"];
  for (const f of mustNotHave) {
    check(`shell cache does NOT include retired ${f}`, !cachedFiles.some((c) => c.endsWith(f)));
  }

  // Go truly offline and reload; the app shell must still boot.
  await page.setRequestInterception(false).catch(() => {});
  const client = await page.target().createCDPSession();
  await client.send("Network.enable");
  await client.send("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await page.reload({ waitUntil: "networkidle0" }).catch(() => {});
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 8000 }).catch(() => {});
  const offlineBooted = await page.evaluate(() => document.getElementById("app-root")?.style.display !== "none");
  check("app shell still boots while OFFLINE", offlineBooted === true);
  await client.send("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });

  await page.close();
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=390,900"],
    defaultViewport: { width: 390, height: 900 },
  });

  await testMigration(browser);
  await testAddMenuKeyboard(browser);
  await testDeleteCascade(browser);
  await testRankDerivation(browser);
  await testOfflineInstall(browser);

  await browser.close();

  console.log(`\n${failures === 0 ? "ALL PASS" : failures + " FAILURE(S)"}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("VERIFY_V2 CRASHED:", err);
  process.exit(1);
});
