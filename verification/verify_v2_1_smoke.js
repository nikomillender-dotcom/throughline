// v2.1 UI smoke test: boots the real app in a real Chrome, confirms no
// console/page errors on cold boot, walks the new onboarding (Back button +
// 6 steps), and confirms the app reaches Today cleanly. This is the first
// layer; verify_v2_1_ui_flows.js covers the deeper interactive flows.
// Run: node verification/verify_v2_1_smoke.js

const puppeteer = require("puppeteer-core");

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

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });

  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (msg) => {
    if (msg.type() === "error") pageErrors.push(msg.text());
  });

  await page.evaluateOnNewDocument(() => localStorage.clear());
  await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 300));

  // v3: signed-out renders ONLY the auth screens (contract.v3.js); this
  // suite specifically wants to exercise ONBOARDING itself, so it signs up
  // a throwaway account and clears the PIN vault WITHOUT using the shared
  // bootSignedIn helper (which also auto-skips onboarding), landing on
  // onboarding step 1 for the rest of this file's existing assertions.
  //
  // v3 trial-fix round: continue now signs out and lands on #/signin with a
  // confirmation, instead of straight into the app (Niko's UX ruling), so
  // this suite signs back in for real before reaching onboarding.
  const smoke21User = "smoke21" + Date.now();
  const smoke21Pass = "correcthorsebatterystaple";
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.type("#su-username", smoke21User);
  await page.type("#su-password", smoke21Pass);
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", smoke21User);
  await page.type("#si-password", smoke21Pass);
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForSelector("#ob-heading", { timeout: 5000 });

  assert(pageErrors.length === 0, `no console/page errors on cold boot + signup (got: ${JSON.stringify(pageErrors)})`);

  // ---- Onboarding: 6 steps, Back button from step 2 ----
  const step1Heading = await page.$eval("#ob-heading", (el) => el.textContent);
  assert(step1Heading === "Welcome to Throughline", `step 1 heading is "Welcome to Throughline" (got "${step1Heading}")`);
  assert((await page.$("#ob-back")) === null, "Back button hidden on step 1");

  await page.click("#ob-next");
  await new Promise((r) => setTimeout(r, 50));
  let heading = await page.$eval("#ob-heading", (el) => el.textContent);
  assert(heading === "Add your people", `step 2 heading is "Add your people" (got "${heading}")`);
  assert((await page.$("#ob-back")) !== null, "Back button visible from step 2");

  // Focus check (A1/W4): heading should hold focus after Next.
  const activeIsHeading = await page.evaluate(() => document.activeElement && document.activeElement.id === "ob-heading");
  assert(activeIsHeading, "focus lands on the step heading after Next (not the button)");

  await page.click("#ob-next"); // step 3
  await page.click("#ob-back"); // back to step 2
  await new Promise((r) => setTimeout(r, 50));
  heading = await page.$eval("#ob-heading", (el) => el.textContent);
  assert(heading === "Add your people", `Back returns to step 2 (got "${heading}")`);
  const activeIsHeadingAfterBack = await page.evaluate(() => document.activeElement && document.activeElement.id === "ob-heading");
  assert(activeIsHeadingAfterBack, "focus lands on the step heading after Back (not the Back button)");

  // Walk to the end via Next, confirm 6 steps total and the closing copy/button.
  for (let i = 0; i < 4; i++) {
    await page.click("#ob-next").catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
  }
  const lastHeading = await page.$eval("#ob-heading", (el) => el.textContent);
  assert(lastHeading === "Get started", `step 6 heading is "Get started" (got "${lastHeading}")`);
  assert((await page.$("#ob-done")) !== null, "step 6 shows the Get started button");
  assert((await page.$("#ob-next")) === null, "step 6 has no Next button");

  await page.click("#ob-done");
  await new Promise((r) => setTimeout(r, 300));
  const hash = await page.evaluate(() => location.hash);
  assert(hash === "#/today", `Get started lands on #/today, unchanged from v2 (got "${hash}")`);

  assert(pageErrors.length === 0, `still no console/page errors after the onboarding walk (got: ${JSON.stringify(pageErrors)})`);

  // ---- Org autocomplete is present and wired on the add-partner form ----
  await page.goto(`${BASE}/index.html#/partners/new`, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 150));
  const orgInput = await page.$("#f-org");
  assert(orgInput !== null, "the org input exists on the add-partner form");
  const role = await page.$eval("#f-org", (el) => el.getAttribute("role"));
  assert(role === "combobox", `org input has role="combobox" (got "${role}")`);
  const hasDatalist = await page.$("#org-options");
  assert(hasDatalist === null, "the old <datalist> is gone from the org field");

  // Confirm the E1-slimmed create form has NO promise field, NO rhythm control.
  assert((await page.$("#f-promise")) === null, "E1: no promise field on the add-partner form");
  assert((await page.$("#f-cadence-override")) === null, "E1: no rhythm override control on the add-partner form");
  assert((await page.$("#f-next-date")) === null, "E1: no next-follow-up date picker on the add-partner form");
  assert((await page.$("#f-event-talked")) === null, "E1: no 'what was said' field on the add-partner form");

  console.log(`\n${results.pass} passed, ${results.fail} failed.`);
  await browser.close();
  process.exit(results.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error("Verification script crashed:", e);
  process.exit(1);
});
