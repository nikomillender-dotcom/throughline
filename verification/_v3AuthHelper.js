// Shared v3 auth boot helper for the LEGACY (pre-v3) verification suites.
//
// v3 adds a hard gate (THL-CONTRACT-v3, contract.v3.js): signed-out, the
// composition root renders ONLY the auth screens. Every pre-v3 suite in
// this folder was written against a gate-less local mode and opens with
// "clear localStorage, click #ob-skip"; under v3 that now lands on
// #/signin instead of onboarding, since there is no session yet. Rather
// than have Edelgard/Frederick read a wall of red from suites that are
// still exercising real, still-correct v2/v2.1 behavior, this ONE helper
// does the minimum new step (sign up a throwaway test account) each suite
// needs, then hands back to that suite's OWN existing logic unchanged.
//
// Deliberately NOT used by verify_http_mode.js: that suite tests the OLD
// email/password HTTP-mode login screen, which THL-CONTRACT-v3 retires
// outright (no email field may exist anywhere in the app). That suite is
// flagged as a known, contract-driven casualty in the build report, not
// silently patched to pretend the old screen still exists.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Clears storage, boots the app fresh, signs up a throwaway account, and
 * skips onboarding if present. Leaves the page on #/today.
 * @param {import('puppeteer-core').Page} page
 * @param {string} base e.g. "http://localhost:5173"
 * @param {string} [usernamePrefix] defaults to "legacy"
 */
async function bootSignedIn(page, base, usernamePrefix = "legacy") {
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector('a[href="#/signup"]', { timeout: 5000 });
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  const uname = usernamePrefix + Date.now() + Math.floor(Math.random() * 1000);
  await page.type("#su-username", uname);
  await page.type("#su-password", "correcthorsebatterystaple");
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await wait(300);
  const skip = await page.$("#ob-skip");
  if (skip) {
    await skip.click();
    await wait(200);
  }
  return uname;
}

module.exports = { bootSignedIn };
