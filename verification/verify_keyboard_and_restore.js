// Keyboard-only walk of Today's triage (Fix 4: "Not yet" must mutate nothing)
// plus the archived-partner Restore flow (INV-1 enforced on restore).
const puppeteer = require("puppeteer-core");
const path = require("path");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", defaultViewport: { width: 390, height: 900 } });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.click("#ob-skip");
  await page.waitForFunction(() => location.hash === "#/today");

  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Keyboard Test Org");
  await page.type("#f-email", "kb@example.org");
  await page.click("input[name='f-prong'][value='community']");
  await page.evaluate((v) => { document.getElementById("f-next-date").value = v; }, localDateStr());
  await page.click("#partner-form button[type=submit]");
  await page.waitForFunction(() => location.hash === "#/partners");

  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await page.waitForSelector(".triage-queue li");
  const before = await page.evaluate(async () => {
    const mod = await import("/src/store/localStorageDataStore.js");
    return null; // can't reach the module instance from outside; read via UI instead
  }).catch(() => null);

  const nextDateBefore = await page.$eval(".tri-card__action", (el) => el.textContent);

  // Keyboard-only: Tab to the "Do now" button inside the first card and activate with Enter.
  await page.focus(".triage-queue li:first-child button[data-act='do-now']");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".triage-queue li:first-child #confirm-not-yet");
  const activeIsNotYet = await page.evaluate(() => document.activeElement?.id);
  console.log("Focus landed on:", activeIsNotYet);

  // Tab-reachability check: confirm-log and confirm-not-yet are both real buttons.
  const bothAreButtons = await page.evaluate(() => {
    const li = document.querySelector(".triage-queue li:first-child");
    return {
      logIsButton: li.querySelector("#confirm-log")?.tagName,
      notYetIsButton: li.querySelector("#confirm-not-yet")?.tagName,
    };
  });
  console.log("Confirm buttons are real <button> elements:", bothAreButtons);

  // Press "Not yet" via keyboard: must mutate NOTHING (Fix 4).
  await page.focus(".triage-queue li:first-child #confirm-not-yet");
  await page.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 200));
  const stillThreeButtons = await page.$$eval(".triage-queue li:first-child .btn-row button", (els) => els.map((b) => b.textContent.trim()));
  console.log('After "Not yet", card buttons are back to:', stillThreeButtons);
  const cardCountAfterNotYet = await page.$$eval(".triage-queue li", (els) => els.length);
  console.log("Queue count after Not yet (should be unchanged, 1):", cardCountAfterNotYet);

  // ---- Archived restore requires a date (INV-1) ----
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await page.click(".partner-row");
  await page.waitForSelector("#archive-btn");
  await page.click("#archive-btn");
  await page.waitForSelector('input[name="archive-reason"]');
  await page.click('input[name="archive-reason"][value="Handed off"]');
  await page.click("#confirm-archive");
  await page.waitForFunction(() => location.hash === "#/partners");

  const showArchived = await page.$("#show-archived");
  await showArchived.click();
  await new Promise((r) => setTimeout(r, 300));
  await page.click("[data-restore]");
  await page.waitForFunction(() => location.hash.includes("restore=1"));
  const restoreNoticeVisible = await page.$eval(".nudge-card p", (el) => el.textContent).catch(() => null);
  console.log("Restore notice:", restoreNoticeVisible);

  // Try to save WITHOUT a date first (simulate clearing it) to confirm INV-1 blocks it.
  await page.evaluate(() => { document.getElementById("f-next-date").value = ""; });
  await page.click("#partner-form button[type=submit]");
  await new Promise((r) => setTimeout(r, 200));
  const errorShown = await page.$eval("#next-date-error", (el) => ({ hidden: el.hidden, text: el.textContent }));
  console.log("Restore without a date blocked with error:", errorShown);

  // Now use the suggested date and confirm restore succeeds.
  await page.click("#use-suggested");
  await page.click("#partner-form button[type=submit]");
  await page.waitForFunction(() => location.hash === "#/partners");
  const archivedStillShown = await page.$$eval(".partner-row--archived", (els) => els.length);
  console.log("Archived rows remaining after restore (should be 0):", archivedStillShown);

  await browser.close();
}

main().catch((e) => { console.error("KEYBOARD/RESTORE VERIFICATION FAILED:", e); process.exit(1); });
