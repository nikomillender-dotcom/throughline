// Verification harness (Lysithea, dev-only, not shipped). Drives the real
// app in headless Chrome via puppeteer-core against the local system Chrome
// install, exercising the flows the Manager asked for. Writes screenshots
// and a console-error log to verification/out/.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

const consoleErrors = [];
const log = (...args) => console.log(...args);

// Mirror src/store/dateUtil.js's LOCAL date formatting (never toISOString,
// which is UTC and can be a day off from the app's own local "today").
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

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name), fullPage: true });
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=390,900"],
    defaultViewport: { width: 390, height: 900 },
  });
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));

  // ---- Boot (v3: signed-out lands on #/signin, so sign up first; see
  //      _v3AuthHelper.js) ----
  await bootSignedIn(page, BASE, "verify");
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 5000 });
  await shot(page, "01-onboarding.png");
  const h2El = await page.$("h2");
  log("Boot OK, post-signup heading:", h2El ? await page.$eval("h2", (el) => el.textContent) : "(none, already on Today)");

  // ---- Onboarding: already skipped by bootSignedIn ----
  await page.waitForFunction(() => location.hash === "#/today");
  await shot(page, "02-today-empty.png");
  const emptyTitle = await page.$eval(".empty-state h2", (el) => el.textContent).catch(() => null);
  log("Today empty state:", emptyTitle);

  // ---- Add a partner (overdue, to populate triage) ----
  // v2.1: creation no longer has #f-next-date (E1 slimming). Create first,
  // then edit to set the overdue date for triage testing.
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Dallas Public Library");
  await page.type("#f-contact-name", "Maria Alvarez");
  await page.type("#f-email", "maria@example.org");
  await page.click('input[name="f-prong"][value="community"]');
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  const card1Hash = await page.evaluate(() => location.hash);
  const card1Id = card1Hash.match(/#\/partners\/([^/?]+)/)[1];
  // Edit to set overdue date
  await page.goto(BASE + `/index.html#/partners/${card1Id}/edit`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  const overdueDate = localDateStrOffset(-3);
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, overdueDate);
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/"));
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await shot(page, "03-partners-after-add.png");
  log("Partner added OK");

  // ---- Add a second partner to snooze, third to drop ----
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Woodrow Wilson HS");
  await page.click('input[name="f-prong"][value="school"]');
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  const card2Hash = await page.evaluate(() => location.hash);
  const card2Id = card2Hash.match(/#\/partners\/([^/?]+)/)[1];
  const todayStr2 = localDateStr();
  await page.goto(BASE + `/index.html#/partners/${card2Id}/edit`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, todayStr2);
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/"));

  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Acme Staffing");
  await page.click('input[name="f-prong"][value="employer"]');
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  const card3Hash = await page.evaluate(() => location.hash);
  const card3Id = card3Hash.match(/#\/partners\/([^/?]+)/)[1];
  await page.goto(BASE + `/index.html#/partners/${card3Id}/edit`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, todayStr2);
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/"));

  // ---- Today: triage queue with 3 cards ----
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await page.waitForSelector(".triage-queue li");
  const cardCount = await page.$$eval(".triage-queue li", (els) => els.length);
  log("Triage queue card count:", cardCount);
  const heroText = await page.$eval("#due-hero", (el) => el.textContent);
  log("Hero due line:", heroText);
  await shot(page, "04-today-triage.png");

  // Do now -> Log it (on Dallas Public Library, has email so mailto fires; we intercept nothing, just confirm state)
  const firstOrg = await page.$eval(".triage-queue li .tri-card__org", (el) => el.textContent);
  log("First card org:", firstOrg);
  await page.click(".triage-queue li:first-child button[data-act='do-now']");
  await page.waitForSelector(".triage-queue li:first-child #confirm-log");
  await shot(page, "05-do-now-confirm.png");
  await page.click(".triage-queue li:first-child #confirm-log");
  await page.waitForFunction((n) => document.querySelectorAll(".triage-queue li").length === n, {}, cardCount - 1);
  const liveMsg1 = await page.$eval("#live-region", (el) => el.textContent);
  log("Live region after Log it:", liveMsg1);

  // Snooze the next card
  await page.click(".triage-queue li:first-child button[data-act='snooze']");
  await page.waitForSelector(".triage-queue li:first-child [data-snooze='3']");
  await page.click(".triage-queue li:first-child [data-snooze='3']");
  await page.click(".triage-queue li:first-child #snooze-confirm");
  await page.waitForFunction((n) => document.querySelectorAll(".triage-queue li").length === n, {}, cardCount - 2);
  const liveMsg2 = await page.$eval("#live-region", (el) => el.textContent);
  log("Live region after snooze:", liveMsg2);

  // Drop the last card
  await page.click(".triage-queue li:first-child button[data-act='drop']").catch(async () => {
    // If queue emptied already skip
  });
  const remaining = await page.$$eval(".triage-queue li", (els) => els.length).catch(() => 0);
  if (remaining > 0) {
    await page.waitForSelector(".triage-queue li:first-child input[type=radio]");
    await page.click(".triage-queue li:first-child input[type=radio]");
    await page.click(".triage-queue li:first-child #drop-confirm");
    await new Promise((r) => setTimeout(r, 400));
    const liveMsg3 = await page.$eval("#live-region", (el) => el.textContent);
    log("Live region after drop:", liveMsg3);
  }
  await shot(page, "06-today-after-triage.png");

  // ---- v2: the consolidated partner form's save-and-add-another, with
  // event-tag + prong carry-forward (the old quick-capture loop, now living
  // in partnerForm.js, section 6). #/capture is retired.
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-event-tag", "State Fair 2026");
  await page.type("#f-org", "Region 10 ESC");
  await page.type("#f-contact-name", "Jordan Lee");
  await page.click('input[name="f-prong"][value="school"]');
  await shot(page, "07-partner-form-add-another.png");
  await page.click("#save-and-add-another");
  await page.waitForFunction(() => document.querySelector("#f-org").value === "");
  const tagCarried = await page.$eval("#f-event-tag", (el) => el.value);
  const prongCarried = await page.$eval('input[name="f-prong"]:checked', (el) => el.value);
  log("Carry-forward event tag:", tagCarried, "prong:", prongCarried);
  await shot(page, "08-partner-form-carried.png");

  // ---- .ics download check (intercept download via CDP) ----
  // v2: Calendar lives at #/settings/calendar now (More -> Settings, section 8).
  const client = await page.target().createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });
  await page.goto(BASE + "/index.html#/settings/calendar", { waitUntil: "networkidle0" });
  await page.click("#export-ics");
  await new Promise((r) => setTimeout(r, 600));
  await page.click("#export-weekly-ics");
  await new Promise((r) => setTimeout(r, 600));

  // ---- JSON export ----
  // v2: Backup lives at #/settings/backup now.
  await page.goto(BASE + "/index.html#/settings/backup", { waitUntil: "networkidle0" });
  await page.click("#export-backup");
  await new Promise((r) => setTimeout(r, 600));
  await shot(page, "09-settings-backup.png");

  const downloaded = fs.readdirSync(OUT).filter((f) => !f.endsWith(".png"));
  log("Downloaded files:", downloaded);

  // ---- JSON import: re-import the backup we just exported (self-merge, should be a no-op) ----
  const backupFile = downloaded.find((f) => f.startsWith("throughline-backup"));
  if (backupFile) {
    const input = await page.$("#import-file");
    await input.uploadFile(path.join(OUT, backupFile));
    await new Promise((r) => setTimeout(r, 600));
    await shot(page, "10-import-result.png");
    const resultText = await page.$eval("#import-result", (el) => el.textContent).catch(() => "(none)");
    log("Import result text:", resultText.slice(0, 300));
  } else {
    log("WARNING: backup file not found in download dir:", downloaded);
  }

  // ---- Refresh mid-flow: prove the hydration guard doesn't wipe data ----
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  const beforeCount = await page.$$eval(".partner-list li", (els) => els.length);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-list-wrap li, .empty-state");
  const afterCount = await page.$$eval(".partner-list li", (els) => els.length).catch(() => 0);
  log("Partner count before refresh:", beforeCount, "after refresh:", afterCount);
  await shot(page, "11-after-refresh.png");

  // ---- Keyboard walk of Today ----
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await page.keyboard.press("Tab"); // skip link
  await page.keyboard.press("Tab"); // wordmark
  const activeAfterTabs = await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120));
  log("Focus after 2 tabs:", activeAfterTabs);

  fs.writeFileSync(path.join(OUT, "console-errors.json"), JSON.stringify(consoleErrors, null, 2));
  log("Console errors captured:", consoleErrors.length, consoleErrors);

  await browser.close();
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
