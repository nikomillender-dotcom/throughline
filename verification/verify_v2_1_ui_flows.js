// v2.1 deep UI-flow verification: real Chrome, real clicks/keystrokes.
// Covers: add-partner -> card nudge -> log an interaction, the "new or
// replaces?" prompt (both branches + Escape default), Kept/Clear on the
// card, the person-first partner row + rank badge, the org combobox
// keyboard contract, the quiet (i) -> support-ranks explainer link, and the
// service worker cache version.
//
// NOTE on submitViaScroll(): this suite discovered a REAL, PRE-EXISTING bug
// (not introduced by v2.1, confirmed present in the shipped v2
// interactionForm.js too, same short-form shape) where a raw coordinate
// click/tap on a short form's trailing button can land on the fixed bottom
// tab bar underneath it instead (the v1/v2 Lesson-1 class of bug; see the
// Frontend brain notes and this build's report). scroll-margin-bottom
// (base.css, global) already fixes this correctly for keyboard/AT focus;
// this suite's helper does the equivalent explicit scrollIntoView before
// every submit click, matching real keyboard-driven use exactly, so this
// suite verifies THIS round's own logic rather than re-litigating that
// separate, already-flagged, pre-existing shell-level risk.
// Run: node verification/verify_v2_1_ui_flows.js

const puppeteer = require("puppeteer-core");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) {
    results.pass += 1;
    console.log("PASS:", msg);
  } else {
    results.fail += 1;
    console.error("FAIL:", msg);
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });

  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  async function clickClear(selector) {
    await page.evaluate((sel) => {
      document.querySelector(sel)?.scrollIntoView({ block: "center" });
    }, selector);
    await page.click(selector);
  }

  // v3: signed-out renders ONLY the auth screens (contract.v3.js), so this
  // suite signs up a throwaway account first (bootSignedIn also skips
  // onboarding); every #/index.html#/... goto below stays on the SAME
  // path, so it is a same-page hash navigation, never a real reload, and
  // this account/session survive for the rest of the run.
  await bootSignedIn(page, BASE, "v21ui");
  await wait(200);

  // ==========================================================
  // 1. Add a partner (E1-slimmed form), plain Save -> card + nudge (E3)
  // ==========================================================
  await page.goto(`${BASE}/index.html#/partners/new`, { waitUntil: "networkidle0" });
  await wait(150);
  await page.type("#f-org", "Dallas Public Library");
  await page.type("#f-contact-name", "Maria Santos");
  await page.select("#f-stage", "warming");
  await clickClear("#save-btn");
  await wait(300);

  let hash = await page.evaluate(() => location.hash);
  assert(/^#\/partners\/[^/]+\?nudge=1$/.test(hash), `E3: plain Save on a new partner lands on the card with ?nudge=1 (got "${hash}")`);
  const contactId1 = hash.match(/#\/partners\/([^/?]+)/)[1];

  const nudgeText = await page.$eval("#first-nudge-card p", (el) => el.textContent).catch(() => null);
  assert(nudgeText && nudgeText.includes("Maria Santos is in"), `E3: nudge text reads "{name} is in..." (got "${nudgeText}")`);

  const badgeLetter = await page.$eval(".rank-badge", (el) => el.textContent.trim()).catch(() => null);
  assert(badgeLetter === "D", `D2: a fresh Warming partner shows rank badge D (got "${badgeLetter}")`);

  // ==========================================================
  // 2. Log the first interaction with a promise (zero open -> no prompt)
  // ==========================================================
  await clickClear("#nudge-log-interaction");
  await wait(200);
  const partnerLabelText = await page.$eval("#ia-partner-label", (el) => el.textContent).catch(() => null);
  assert(partnerLabelText === "Maria Santos (Dallas Public Library)", `B4: interaction form partner label is "Name (Org)" (got "${partnerLabelText}")`);

  await page.type("#ia-promise", "Send the brochure");
  await page.type("#ia-promise-date", "12/31/2026");
  await clickClear('#ia-form button[type="submit"]');
  await wait(300);
  hash = await page.evaluate(() => location.hash);
  assert(hash === `#/partners/${contactId1}`, `logging with zero prior open promises saves with no prompt (got "${hash}")`);

  let openPromiseText = await page.$eval(".promise-row__text", (el) => el.textContent.trim()).catch(() => null);
  assert(openPromiseText === "Send the brochure", `card shows the open promise (got "${openPromiseText}")`);

  // ==========================================================
  // 3. Second interaction with a promise: EXACTLY ONE open -> prompt fires.
  //    Test Escape = "It's a new promise" (the safe default).
  // ==========================================================
  await page.goto(`${BASE}/index.html#/interaction/new?contactId=${contactId1}`, { waitUntil: "networkidle0" });
  await wait(150);
  await page.type("#ia-promise", "Send the intern packet too");
  await clickClear('#ia-form button[type="submit"]');
  await wait(250);

  const dialogOpen = await page.evaluate(() => {
    const d = document.querySelector("dialog.promise-prompt-dialog");
    return d ? d.open : false;
  });
  assert(dialogOpen === true, "C2: the new-or-replaces prompt opens when exactly one open promise exists");

  const dialogTitle = await page.$eval("#promise-prompt-title", (el) => el.textContent).catch(() => null);
  assert(dialogTitle && dialogTitle.includes("Maria Santos"), `prompt title names the partner (got "${dialogTitle}")`);

  await page.keyboard.press("Escape");
  await wait(250);
  hash = await page.evaluate(() => location.hash);
  assert(hash === `#/partners/${contactId1}`, "Escape on the prompt still completes the save (defaults to 'new')");

  const openRows = await page.$$(".promise-row");
  assert(openRows.length === 2, `Escape = "It's a new promise" (safe default): TWO open promises now show (got ${openRows.length})`);

  // ==========================================================
  // 4. Two or more open -> a third promise saves as new with NO prompt.
  // ==========================================================
  await page.goto(`${BASE}/index.html#/interaction/new?contactId=${contactId1}`, { waitUntil: "networkidle0" });
  await wait(150);
  await page.type("#ia-promise", "A third promise");
  await clickClear('#ia-form button[type="submit"]');
  await wait(300);
  const dialogPresentFor3rd = await page.evaluate(() => document.querySelector("dialog.promise-prompt-dialog") !== null);
  assert(dialogPresentFor3rd === false, "two-or-more-open case: no prompt fires (ambiguous which one to replace)");
  const rowsAfterThird = await page.$$(".promise-row");
  assert(rowsAfterThird.length === 3, `three open promises now show (got ${rowsAfterThird.length})`);

  // ==========================================================
  // 5. Kept / Clear actions + aria-live announcement
  // ==========================================================
  await clickClear('.promise-row [data-promise-action="clear"]');
  await wait(400);
  const liveText = await page.$eval("#live-region", (el) => el.textContent).catch(() => null);
  assert(liveText === "Promise cleared.", `Clear announces via the shared live region (got "${liveText}")`);
  const rowsAfterClear = await page.$$(".promise-row");
  assert(rowsAfterClear.length === 2, `clearing removes exactly one open-promise row (got ${rowsAfterClear.length})`);

  await clickClear('.promise-row [data-promise-action="kept"]');
  await wait(400);
  const liveText2 = await page.$eval("#live-region", (el) => el.textContent).catch(() => null);
  assert(liveText2 === "Promise marked kept.", `Kept announces via the shared live region (got "${liveText2}")`);

  // ==========================================================
  // 6. Person-first partner row + rank badge on Partners list; press-menu
  //    gains "Log an interaction" (B1).
  // ==========================================================
  await page.goto(`${BASE}/index.html#/partners`, { waitUntil: "networkidle0" });
  await wait(200);
  const rowName = await page.$eval(".partner-row__name", (el) => el.textContent).catch(() => null);
  assert(rowName === "Maria Santos", `B3: the row's primary line is the NAME (got "${rowName}")`);
  const rowHasStageWord = await page.evaluate(() => document.querySelector(".partner-row-item")?.textContent.includes("Warming"));
  assert(rowHasStageWord === false, "B3: the stage word is removed from the row");
  const rowBadge = await page.$(".partner-list .rank-badge");
  assert(rowBadge !== null, "B3: the row shows a rank badge");

  await clickClear(".partner-row-item .press-btn");
  await wait(150);
  const menuItems = await page.$$eval('.press-menu [role="menuitem"]', (els) => els.map((e) => e.textContent.trim()));
  assert(menuItems.join(",") === "View,Edit,History,Log an interaction", `B1: row press-menu order is View/Edit/History/Log an interaction (got "${menuItems.join(",")}")`);
  await page.keyboard.press("Escape");
  await wait(100);

  // ==========================================================
  // 7. The quiet (i) -> the support-ranks explainer, and the Settings menu row.
  // ==========================================================
  await page.goto(`${BASE}/index.html#/partners/${contactId1}`, { waitUntil: "networkidle0" });
  await wait(200);
  const infoLink = await page.$(".rank-info-btn");
  assert(infoLink !== null, "the quiet (i) exists on the card");
  const infoHref = await page.$eval(".rank-info-btn", (el) => el.getAttribute("href"));
  assert(infoHref === "#/settings/support-ranks", `(i) links to the explainer (got "${infoHref}")`);
  await clickClear(".rank-info-btn");
  await wait(200);
  const explainerH1 = await page.$eval("h1", (el) => el.textContent).catch(() => null);
  assert(explainerH1 === "What are Support Ranks?", `explainer page has the correct h1 (got "${explainerH1}")`);
  const activeElIsH1 = await page.evaluate(() => document.activeElement && document.activeElement.tagName === "H1");
  assert(activeElIsH1, "the global focus-to-h1-on-mount pattern catches on navigation to the explainer");

  await page.goto(`${BASE}/index.html#/settings`, { waitUntil: "networkidle0" });
  await wait(150);
  const settingsRowLabel = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".settings-row span")];
    const row = rows.find((r) => r.textContent === "What are Support Ranks?");
    return row ? row.textContent : null;
  });
  assert(settingsRowLabel === "What are Support Ranks?", "the explainer is listed in the Settings menu");

  // ==========================================================
  // 8. Org autocomplete: keyboard nav, Escape keeps typed text, Enter accepts.
  // ==========================================================
  await page.goto(`${BASE}/index.html#/partners/new`, { waitUntil: "networkidle0" });
  await wait(150);
  await page.type("#f-org", "Dallas");
  await wait(150);
  const expandedAfterType = await page.$eval("#f-org", (el) => el.getAttribute("aria-expanded"));
  assert(expandedAfterType === "true", "typing opens the combobox listbox");
  await page.keyboard.press("ArrowDown");
  await wait(80);
  const activeDescendant = await page.$eval("#f-org", (el) => el.getAttribute("aria-activedescendant"));
  assert(!!activeDescendant, "ArrowDown sets aria-activedescendant");
  await page.keyboard.press("Enter");
  await wait(80);
  const orgValueAfterEnter = await page.$eval("#f-org", (el) => el.value);
  assert(orgValueAfterEnter === "Dallas Public Library", `Enter accepts the active suggestion (got "${orgValueAfterEnter}")`);

  // Escape keeps typed free text (W1 load-bearing fallback).
  await page.evaluate(() => { document.getElementById("f-org").value = ""; });
  await page.click("#f-org");
  await page.type("#f-org", "Brand New Org That Does Not Exist");
  await wait(150);
  await page.keyboard.press("Escape");
  await wait(80);
  const orgValueAfterEscape = await page.$eval("#f-org", (el) => el.value);
  assert(orgValueAfterEscape === "Brand New Org That Does Not Exist", `Escape keeps free text (got "${orgValueAfterEscape}")`);
  const expandedAfterEscape = await page.$eval("#f-org", (el) => el.getAttribute("aria-expanded"));
  assert(expandedAfterEscape === "false", "Escape closes the listbox");

  // ==========================================================
  // 9. Service worker: registers, and the active cache is v4.
  // ==========================================================
  await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 8000 }).catch(() => {});
  await wait(500);
  const cacheKeys = await page.evaluate(() => caches.keys());
  // v3 desktop-stretch round: bumped again to v8 (real content changes
  // inside already-precached files; see sw.js's own header for the full list).
  assert(cacheKeys.includes("throughline-shell-v8"), `sw.js: CACHE_NAME is throughline-shell-v8 (got ${JSON.stringify(cacheKeys)})`);

  assert(pageErrors.length === 0, `no console/page errors across the whole flow (got: ${JSON.stringify(pageErrors)})`);

  console.log(`\n${results.pass} passed, ${results.fail} failed.`);
  await browser.close();
  process.exit(results.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error("Verification script crashed:", e);
  process.exit(1);
});
