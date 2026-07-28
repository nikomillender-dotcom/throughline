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
// verify_http_mode.js RETIRED this round (Edelgard, ADJ-2 in
// edelgard-v3-integration.md): it drove the OLD email/password HTTP-mode
// login screen, which THL-CONTRACT-v3 retires outright (no email field may
// exist anywhere in the app) and which Lysithea already removed from the
// composition root. Rewriting it against the new username-based flow would
// need either a live Supabase project or a username-auth retrofit of the
// old self-hosted backend, neither of which exists or was asked for; retire,
// don't improvise a half-working rewrite. Full reasoning in the report.
//
// v3 trial-fix round (Edelgard, 2026-07-21): Niko's UX ruling changed what
// happens after the vault's continue button. It used to establish the
// session AND drop straight into the app; now it signs the fresh account
// OUT and lands on #/signin with a confirmation, so account creation always
// ends with one explicit sign-in, matching a returning user. This helper
// now performs that real sign-in itself before handing back to the caller,
// so every suite using bootSignedIn keeps landing on an authenticated
// #/today (or onboarding), exactly as before, with no per-suite changes.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Clears storage, boots the app fresh, signs up a throwaway account, saves
 * the vault, signs back in for real (the new post-creation flow), and skips
 * onboarding if present. Leaves the page on #/today.
 * @param {import('puppeteer-core').Page} page
 * @param {string} base e.g. "http://localhost:5175"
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
  const pass = "correcthorsebatterystaple";
  await page.type("#su-username", uname);
  await page.type("#su-password", pass);
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", uname);
  await page.type("#si-password", pass);
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  await wait(300);
  const skip = await page.$("#ob-skip");
  if (skip) {
    await skip.click();
    await wait(200);
  }
  return uname;
}

module.exports = { bootSignedIn };
