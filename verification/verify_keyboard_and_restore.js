// Keyboard-only walk of Today's triage (Fix 4: "Not yet" must mutate nothing)
// plus the archived-partner Restore flow (INV-1 enforced on restore).
const puppeteer = require("puppeteer-core");
const path = require("path");
const { bootSignedIn } = require("./_v3AuthHelper.js");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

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

  await bootSignedIn(page, BASE, "kbtest");
  await page.waitForFunction(() => location.hash === "#/today");

  // v2.1: creation no longer has #f-next-date; plain save lands on the card.
  // Need to set today's date via edit so the partner appears in triage.
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Keyboard Test Org");
  await page.type("#f-email", "kb@example.org");
  await page.click("input[name='f-prong'][value='community']");
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  const kbContactId = await page.evaluate(() => location.hash.match(/#\/partners\/([^/?]+)/)[1]);
  await page.goto(BASE + `/index.html#/partners/${kbContactId}/edit`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.evaluate((v) => { document.getElementById("f-next-date").value = v; }, localDateStr());
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/"));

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
  // v2: a row tap opens the character card now (section 3.1); Archive lives
  // in the card's footer (section 5), not the edit form's "Drop this partner".
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await page.waitForSelector(".partner-row[data-open]");
  const restoreId = await page.$eval(".partner-row[data-open]", (el) => el.dataset.open);
  await page.goto(BASE + `/index.html#/partners/${restoreId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#archive-card-btn");
  await page.click("#archive-card-btn");
  await page.waitForSelector('input[name="card-archive-reason"]');
  await page.click('input[name="card-archive-reason"][value="Handed off"]');
  await page.click("#confirm-card-archive");
  await page.waitForFunction(() => location.hash === "#/partners");

  // Pre-existing flake, found (and fixed here) during the v3 desktop-stretch
  // round's full-suite sweep, confirmed via stash-and-compare against clean
  // f4dabf4 to be unrelated to that round's own changes: `waitForFunction`
  // above only waits for the HASH to flip to "#/partners", not for
  // partners.js's own async mount() (it awaits ctx.store.listContacts(...)
  // before setting main.innerHTML) to actually finish painting the search
  // form #show-archived lives in. A `page.$` immediately after can race that
  // paint and return null on a slower run. waitForSelector fixes the actual
  // race (wait for the real element to exist) instead of adding a blind
  // sleep that would just narrow the window without closing it.
  await page.waitForSelector("#show-archived", { timeout: 5000 });
  const showArchived = await page.$("#show-archived");
  await showArchived.click();
  await new Promise((r) => setTimeout(r, 300));
  await page.click("[data-restore]");
  await page.waitForFunction(() => location.hash.includes("restore=1"));
  const restoreNoticeVisible = await page.$eval(".nudge-card p", (el) => el.textContent).catch(() => null);
  console.log("Restore notice:", restoreNoticeVisible);

  // Try to save WITHOUT a date first (simulate clearing it) to confirm INV-1 blocks it.
  await page.evaluate(() => { document.getElementById("f-next-date").value = ""; });
  await page.click("#save-btn");
  await new Promise((r) => setTimeout(r, 200));
  const errorShown = await page.$eval("#next-date-error", (el) => ({ hidden: el.hidden, text: el.textContent }));
  console.log("Restore without a date blocked with error:", errorShown);

  // Now use the suggested date and confirm restore succeeds.
  // v2: saving an EXISTING partner (including a restore) lands back on the
  // character card now (section 3.1's press-menu makes the card "home"),
  // not the flat list.
  await page.click("#use-suggested");
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/"), { timeout: 5000 });
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  const archivedStillShown = await page.$$eval(".partner-row--archived", (els) => els.length);
  console.log("Archived rows remaining after restore (should be 0):", archivedStillShown);

  await browser.close();
}

main().catch((e) => { console.error("KEYBOARD/RESTORE VERIFICATION FAILED:", e); process.exit(1); });
