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
const BASE = "http://localhost:5175";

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

  // v3 auth screens (phone), for the visual-quality pass.
  await page.waitForSelector("#si-username");
  await page.screenshot({ path: path.join(OUT, "viewport-00a-signin.png") });
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.screenshot({ path: path.join(OUT, "viewport-00b-signup.png") });
  const shotsUser = "shots" + Date.now();
  const shotsPass = "correcthorsebatterystaple";
  await page.type("#su-username", shotsUser);
  await page.type("#su-password", shotsPass);
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await page.screenshot({ path: path.join(OUT, "viewport-00c-pin-vault.png") }); // the flagship screen
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  // Niko's UX ruling (v3 trial-fix round): continue now signs out and lands
  // on #/signin with a confirmation banner, instead of straight into the
  // app. Grab a shot of that confirmation, then sign back in for real.
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.screenshot({ path: path.join(OUT, "viewport-00d-signin-confirm.png") });
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", shotsUser);
  await page.type("#si-password", shotsPass);
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForSelector("#ob-skip", { timeout: 5000 });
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
  // v2.1: creation no longer has #f-next-date; plain save lands on the card.
  await page.type("#f-org", "Visual Grading Org");
  await page.type("#f-contact-name", "Grady Grade");
  await page.type("#f-job-title", "Program Manager");
  await page.type("#f-event-tag", "Grading Fair 2026");
  await page.click("input[name='f-prong'][value='community']");
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));

  const contactId = await page.evaluate(() => location.hash.match(/#\/partners\/([^/?]+)/)[1]);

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
  await page.screenshot({ path: path.join(OUT, "viewport-06-archive.png") });

  // v3: an event, for the Events card + attachments + post-event counts shots.
  await page.goto(BASE + "/index.html#/events/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#event-form");
  await page.type("#ev-name", "Visual Grading Career Day");
  await page.evaluate(() => { document.getElementById("ev-date").value = "2026-01-01"; });
  await page.click('input[name="ev-prong"][value="school"]');
  await page.click('input[name="ev-prong"][value="employer"]');
  await page.evaluate(() => document.querySelector("#event-form button[type=submit]")?.click());
  await page.waitForFunction(() => /^#\/events\/[^/]+$/.test(location.hash) && location.hash !== "#/events/new");
  await page.waitForSelector(".ev-postevent");
  await page.screenshot({ path: path.join(OUT, "viewport-07-event-card.png") });

  await page.goto(BASE + "/index.html#/events", { waitUntil: "networkidle0" });
  await page.screenshot({ path: path.join(OUT, "viewport-08-events-list.png") });

  await page.goto(BASE + "/index.html#/settings/recovery-pin", { waitUntil: "networkidle0" });
  await page.screenshot({ path: path.join(OUT, "viewport-09-recovery-pin-settings.png") });

  // ---- Desktop shots (the rail nav, contextual button, master-detail) ----
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, "desktop-01-today.png") });

  await page.goto(BASE + `/index.html#/partners/${contactId}`, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, "desktop-02b-partner-card-richer.png") });

  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, "desktop-02-partners-masterdetail.png") });

  await page.goto(BASE + "/index.html#/events", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, "desktop-03-events.png") });

  await page.goto(BASE + "/index.html#/settings/account", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, "desktop-04-settings-account.png") });

  await browser.close();
})();
