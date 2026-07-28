// Quick smoke test (Lysithea, dev-only): boots the app fresh, walks every
// new v2 screen once, and dumps any console/page errors. Not the full
// verification suite (see verify_v2.js for the real flow coverage); this is
// a fast "does it even load" pass across the whole route surface.
const puppeteer = require("puppeteer-core");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

const errors = [];

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=390,900"],
    defaultViewport: { width: 390, height: 900 },
  });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__unhandled = [];
    window.addEventListener("unhandledrejection", (e) => {
      window.__unhandled.push(String(e.reason && e.reason.stack || e.reason));
    });
  });
  page.on("console", (msg) => { if (msg.type() === "error") { const t = "console: " + msg.text(); errors.push(t); console.log("!!", t); } });
  page.on("pageerror", (err) => { const t = "pageerror: " + err.message; errors.push(t); console.log("!!", t); });
  page.on("requestfailed", (req) => console.log("!! request failed:", req.url(), req.failure()?.errorText));

  // Fresh state every run: clear any localStorage left over from a prior
  // manual/verify.js session before the app boots.
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 5000 });
  console.log("Boot OK");

  // v3: signed-out renders ONLY the auth screens; sign up first (without
  // the shared bootSignedIn helper's auto-skip, since THIS suite wants to
  // test the #ob-skip click wiring itself) to reach onboarding.
  //
  // v3 trial-fix round: continue now signs out and lands on #/signin with a
  // confirmation, instead of straight into the app (Niko's UX ruling), so
  // this suite signs back in for real before reaching onboarding.
  const smokeUser = "smoke" + Date.now();
  const smokePass = "correcthorsebatterystaple";
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.type("#su-username", smokeUser);
  await page.type("#su-password", smokePass);
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", smokeUser);
  await page.type("#si-password", smokePass);
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForSelector("#ob-skip", { timeout: 5000 });

  const skipCount = await page.evaluate(() => document.querySelectorAll("#ob-skip").length);
  console.log("ob-skip element count:", skipCount);
  await page.evaluate(() => { window.__clicked = false; document.getElementById("ob-skip").addEventListener("click", () => { window.__clicked = true; }); });
  await page.click("#ob-skip");
  const wasClicked = await page.evaluate(() => window.__clicked);
  console.log("native click listener fired:", wasClicked);
  await new Promise((r) => setTimeout(r, 1000));
  const hashAfter = await page.evaluate(() => location.hash);
  console.log("hash after skip click:", hashAfter);
  const stored = await page.evaluate(() => localStorage.getItem("throughline:v1:store"));
  console.log("stored settings.onboardedAt:", stored ? JSON.parse(stored).settings.onboardedAt : "(no store)");
  const unhandled = await page.evaluate(() => window.__unhandled);
  console.log("unhandled rejections:", unhandled);
  const mainHTML = await page.evaluate(() => document.getElementById("app-main")?.innerHTML.slice(0, 300));
  console.log("main HTML snippet:", mainHTML);
  await page.waitForFunction(() => location.hash === "#/today", { timeout: 10000 });
  console.log("Onboarding skip OK, Today loaded");

  const routes = [
    "#/partners",
    "#/partners/new",
    "#/log",
    "#/settings",
    "#/settings/backup",
    "#/settings/calendar",
    "#/settings/name",
    "#/settings/rhythm",
    "#/settings/install",
    "#/settings/data",
    "#/settings/about",
    "#/interaction/new",
    "#/activity/new",
  ];
  for (const r of routes) {
    await page.goto(BASE + "/index.html" + r, { waitUntil: "networkidle0" });
    await new Promise((res) => setTimeout(res, 150));
    const h1 = await page.$eval("h1", (el) => el.textContent).catch(() => "(no h1)");
    console.log(`${r} -> h1: "${h1}"`);
  }

  // Add a partner so we can hit the character card + note screens.
  // v2.1: creation no longer has #f-next-date (E1 slimming); plain save lands
  // on the card, not the list (E3 supersedes the v2 "new -> list" ruling).
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Smoke Test Org");
  await page.type("#f-contact-name", "Sam Smoke");
  await page.type("#f-job-title", "Coordinator");
  await page.type("#f-event-tag", "Smoke Fair 2026");
  await page.click('input[name="f-prong"][value="community"]');
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));
  console.log("Partner saved OK (with jobTitle + eventTag)");

  const contactHref = await page.evaluate(() => location.hash.match(/#\/partners\/([^/?]+)/)[1]);
  await page.goto(BASE + "/index.html#/partners/" + contactHref, { waitUntil: "networkidle0" });
  await page.waitForSelector(".rank-bar");
  // v2.1: rank letter is now inside the shared .rank-badge component
  const rankLetter = await page.$eval(".rank-badge", (el) => el.textContent.trim());
  console.log("Character card loaded, rank letter:", rankLetter);

  await page.goto(BASE + "/index.html#/interaction/new?contactId=" + contactHref, { waitUntil: "networkidle0" });
  await page.waitForSelector("#ia-form");
  console.log("Interaction form (preselected) loaded OK");

  fs_write_errors();

  function fs_write_errors() {
    console.log("Errors captured:", errors.length);
    if (errors.length) console.log(JSON.stringify(errors, null, 2));
  }

  await browser.close();
  if (errors.length) process.exit(1);
}

main().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
