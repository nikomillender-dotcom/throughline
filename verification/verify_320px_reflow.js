// Edelgard's integration test: 320px viewport and 200% zoom reflow (SC 1.4.10)
// plus unscripted flows: INV-6 promise override, PII guard, wipe.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name), fullPage: true });
}

async function main() {
  const errors = [];

  // ===== TEST 1: 320px viewport (SC 1.4.10 minimum) =====
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    defaultViewport: { width: 320, height: 568 },
  });
  const page = await browser.newPage();
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push("pageerror: " + err.message));

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 5000 });
  await shot(page, "320-01-signin.png"); // v3: signed-out renders the sign-in screen at this point, not onboarding
  await bootSignedIn(page, BASE, "reflow320");
  await page.waitForFunction(() => location.hash === "#/today");
  await shot(page, "320-02-today-empty.png");

  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await shot(page, "320-03-partner-form.png");

  const hasHScroll1 = await page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth;
  });
  console.log("320px viewport on partner form: horizontal overflow?", hasHScroll1);

  await page.type("#f-org", "Test Org 320");
  await page.waitForSelector("input[name='f-prong'][value='community']");
  await page.evaluate(() => document.querySelector("input[name='f-prong'][value='community']").click());
  // v2.1: creation no longer has #f-next-date (E1 slimming); save lands on card
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await shot(page, "320-04-partners.png");

  // v2: #/capture is retired; the Add pop-menu replaces it (section 1.3).
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await page.click("#add-tab-btn");
  await page.waitForSelector("#add-menu:not([hidden])");
  await shot(page, "320-05-add-menu.png");
  await page.keyboard.press("Escape");

  // v2: More -> Settings (section 8).
  await page.goto(BASE + "/index.html#/settings", { waitUntil: "networkidle0" });
  await shot(page, "320-06-settings.png");

  await page.goto(BASE + "/index.html#/log", { waitUntil: "networkidle0" });
  await shot(page, "320-07-log.png");

  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await shot(page, "320-08-today-triage.png");

  const hasHScroll2 = await page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth;
  });
  console.log("320px viewport on Today: horizontal overflow?", hasHScroll2);
  await browser.close();

  // ===== TEST 2: Unscripted flows =====
  const browser2 = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    defaultViewport: { width: 390, height: 900 },
  });
  const page2 = await browser2.newPage();
  page2.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  await bootSignedIn(page2, BASE, "reflow320b");
  await page2.waitForFunction(() => location.hash === "#/today");

  // INV-6: create a partner, log an interaction with a promise, verify the
  // promise projection pins nextFollowUpDate (v2.1: promises are on activities)
  await page2.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page2.waitForSelector("#partner-form");
  await page2.type("#f-org", "Promise Test Corp");
  await page2.type("#f-contact-name", "Alex");
  await page2.type("#f-email", "alex@example.org");
  await page2.click("input[name='f-prong'][value='employer']");
  await page2.click("#save-btn");
  await page2.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  const promiseContactId = await page2.evaluate(() => location.hash.match(/#\/partners\/([^/?]+)/)[1]);
  console.log("INV-6 test partner created, id:", promiseContactId);

  // Log an interaction with a promise (v2.1: promise fields are on the interaction form)
  const promiseDate = new Date();
  promiseDate.setDate(promiseDate.getDate() + 5);
  const promiseDateStr = localDateStr(promiseDate);
  await page2.goto(BASE + `/index.html#/interaction/new?contactId=${promiseContactId}`, { waitUntil: "networkidle0" });
  await page2.waitForSelector("#ia-form");
  await page2.type("#ia-what", "Discussed partnership materials");
  await page2.type("#ia-promise", "Send partnership materials");
  await page2.evaluate((v) => { document.getElementById("ia-promise-date").value = v; }, promiseDateStr);
  await page2.evaluate(() => document.querySelector("#ia-form button[type='submit']").scrollIntoView({ block: "center" }));
  await page2.click("#ia-form button[type='submit']");
  await page2.waitForFunction(() => location.hash.startsWith("#/partners/"));
  await new Promise((r) => setTimeout(r, 300));

  // Verify promise projected onto the contact: nextFollowUpDate should pin to promiseDueDate
  await page2.goto(BASE + `/index.html#/partners/${promiseContactId}/edit`, { waitUntil: "networkidle0" });
  await page2.waitForSelector("#partner-form");
  const nextDate = await page2.$eval("#f-next-date", (el) => el.value);
  console.log("Next follow-up date after promise interaction:", nextDate, "expected (promise):", promiseDateStr);
  console.log("INV-6 enforced correctly?", nextDate === promiseDateStr);

  const stage = await page2.$eval("#f-stage", (el) => el.value);
  console.log("Stage after interaction:", stage);

  // PII guard test (v2.1: promise PII is guarded on the interaction form now)
  await page2.goto(BASE + `/index.html#/interaction/new?contactId=${promiseContactId}`, { waitUntil: "networkidle0" });
  await page2.waitForSelector("#ia-form");
  await page2.type("#ia-promise", "Jamie Robinson is a student who needs help");
  await page2.click("#ia-what"); // blur the promise field
  await new Promise((r) => setTimeout(r, 200));
  const piiWarning = await page2.$eval("#ia-promise-warning", (el) => ({ hidden: el.hidden, text: el.textContent })).catch(() => ({ hidden: true, text: "(element not found)" }));
  console.log("PII guard triggered:", piiWarning);

  // Wipe flow (v2: Data page lives at #/settings/data, section 8)
  await page2.goto(BASE + "/index.html#/settings/data", { waitUntil: "networkidle0" });
  await page2.click("#clear-all-btn");
  await page2.waitForSelector("#clear-dialog[open]");
  const eraseDisabled = await page2.$eval("#erase-confirm-btn", (el) => el.disabled);
  console.log("Erase button disabled before typing ERASE:", eraseDisabled);
  await page2.type("#erase-confirm-input", "ERASE");
  const eraseEnabled = await page2.$eval("#erase-confirm-btn", (el) => el.disabled);
  console.log("Erase button disabled after typing ERASE:", eraseEnabled);
  await page2.click("#erase-confirm-btn");
  await new Promise((r) => setTimeout(r, 300));
  console.log("Wipe completed, navigated to:", await page2.evaluate(() => location.hash));

  console.log("\n=== Console errors:", errors.length, errors);
  await browser2.close();
}

main().catch((e) => { console.error("REFLOW/UNSCRIPTED VERIFICATION FAILED:", e); process.exit(1); });
