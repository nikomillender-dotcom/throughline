// Non-full-page (real-viewport) screenshots for the final visual grading
// pass (Simbo's visual-quality checklist). v2: swaps the retired #/more
// shot for the new Settings landing + the new flagship screens (Add menu,
// character card with the support-rank bar, status chips in the Log).
const puppeteer = require("puppeteer-core");
const path = require("path");
const fs = require("fs");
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

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", defaultViewport: { width: 390, height: 844 } });
  const page = await browser.newPage();
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.click("#ob-skip");
  await page.waitForFunction(() => location.hash === "#/today");
  await page.screenshot({ path: path.join(OUT, "viewport-01-today-empty.png") });

  // v2: the Add pop-menu, open, staggered pills, "+" rotated.
  await page.click("#add-tab-btn");
  await page.waitForSelector("#add-menu:not([hidden])");
  await new Promise((r) => setTimeout(r, 250)); // let the rise settle for the shot
  await page.screenshot({ path: path.join(OUT, "viewport-02-add-menu.png") });
  await page.keyboard.press("Escape");

  // v2: Settings landing (More -> Settings, section 8.1).
  await page.goto(BASE + "/index.html#/settings", { waitUntil: "networkidle0" });
  await page.screenshot({ path: path.join(OUT, "viewport-03-settings.png") });

  // The consolidated partner form (job title + event fieldset, section 6).
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.screenshot({ path: path.join(OUT, "viewport-04-partner-form.png") });

  // Add a real partner with a few logged interactions so the character card
  // shows a non-trivial rank bar, then screenshot the card + the Log.
  await page.type("#f-org", "Visual Grading Org");
  await page.type("#f-contact-name", "Grady Grade");
  await page.type("#f-job-title", "Program Manager");
  await page.type("#f-event-tag", "Grading Fair 2026");
  await page.click("input[name='f-prong'][value='community']");
  await page.evaluate((v) => { document.getElementById("f-next-date").value = v; }, localDateStr());
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash === "#/partners");

  await page.waitForSelector(".partner-row-item [data-open]");
  const contactId = await page.$eval(".partner-row-item [data-open]", (el) => el.dataset.open);

  await page.goto(BASE + `/index.html#/interaction/new?contactId=${contactId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#ia-form:not([hidden])");
  await page.type("#ia-what", "Talked about the fall partnership renewal");
  await page.click('#ia-form button[type=submit]');
  await page.waitForFunction((id) => location.hash === `#/partners/${id}`, {}, contactId);

  await page.goto(BASE + `/index.html#/partners/${contactId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector(".rank-bar");
  await page.screenshot({ path: path.join(OUT, "viewport-05-character-card.png") });

  await page.goto(BASE + "/index.html#/log", { waitUntil: "networkidle0" });
  await page.waitForSelector(".log-row");
  await page.screenshot({ path: path.join(OUT, "viewport-06-log.png") });

  await browser.close();
})();
