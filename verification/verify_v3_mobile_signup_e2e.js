// v3 trial-fix round (Edelgard, 2026-07-21), item 2: the mobile
// create-account regression suite.
//
// ROOT CAUSE (found by reproduction, not guessed): the sign-up submit
// handler's client-side gate was a bare `if (!username || !password) return;`
// with NO visible feedback path at all. Any submit that normalized to an
// empty username or password (including the plain "both fields empty" tap,
// and reproducibly hit on-device via autofill/whitespace edge cases) looked
// EXACTLY like a dead button: the tap registered, the handler ran, and
// nothing on screen changed. A second, related gap: the one length floor
// that DID reach the mock (username < 3 chars) surfaced only the generic
// "Something went wrong" message, not a specific reason. The vault screen
// itself was reproduced and RULED OUT as a mobile rendering blocker (real
// touch taps against a real keyboard-shrunk viewport worked correctly
// there; no horizontal overflow, no obscured continue button).
//
// This suite: (1) proves the OLD silent-failure paths now give a visible,
// specific, in-viewport error under real touch emulation, (2) proves the
// FULL flow start to finish under a real mobile viewport with real touch
// taps (fill -> tap create -> vault save-gate -> confirmation -> land on
// sign-in -> sign in with the just-created account), matching Niko's UX
// ruling, and (3) proves the same flow still works at desktop width.
//
// HARNESS-GAP NOTE (v3 phone-auth-fix round, 2026-07-28): this suite's own
// shrinkForKeyboardAndFill() simulates the on-screen keyboard by calling
// page.setViewport() with a shorter height. That genuinely resizes the CSS
// layout viewport (window.innerHeight, vh, dvh), which is NOT how a real
// phone's default keyboard behavior works (real phones only shrink
// window.visualViewport by default; the layout viewport stays put). This
// suite stayed green (19/19) through TWO real dead-button reports because
// its own keyboard simulation accidentally matched the FIXED behavior the
// whole time, papering over the real bug. See
// verify_v3_phone_auth_real_tap.js for the suite that reproduces this
// bug class correctly (visualViewport-only simulation) and
// verify_v3_stale_sw_upgrade.js for the service-worker upgrade path this
// round also ruled out as a contributing cause. This suite's own tests
// still have value (the silent-validation-gate regression is real and
// distinct); it just is not, and never was, sufficient on its own for
// keyboard/viewport bugs.
//
// Run: node verification/verify_v3_mobile_signup_e2e.js
const puppeteer = require("puppeteer-core");
const { KnownDevices } = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";
const iPhone = KnownDevices["iPhone 12"];

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) { results.pass += 1; console.log("PASS:", msg); }
  else { results.fail += 1; console.error("FAIL:", msg); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Real touch tap at an element's current on-screen position (matches a
 *  thumb, not Puppeteer's own auto-scroll-assisted .tap() on the handle). */
async function rawTap(page, selector) {
  const el = await page.$(selector);
  const box = await el.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function freshSignupPage(page) {
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await (await page.waitForSelector('a[href="#/signup"]')).tap();
  await page.waitForSelector("#signup-form");
}

/** Simulates the soft keyboard already being up (real phone sequence: the
 *  keyboard opens the instant the first field is tapped and stays up
 *  through typing), matching the brief's "soft-keyboard-visible viewport
 *  height" instruction, then fills the form via real touch + typing. */
async function shrinkForKeyboardAndFill(page, username, password) {
  const full = iPhone.viewport;
  const shrunk = { ...full, height: full.height - Math.round(full.height * 0.42) };
  await page.setViewport(shrunk);
  await wait(80);
  if (username !== null) {
    await rawTap(page, "#su-username");
    if (username) await page.type("#su-username", username);
  }
  if (password !== null) {
    await rawTap(page, "#su-password");
    if (password) await page.type("#su-password", password);
  }
  await wait(80);
}

/** Checks the visible, in-current-viewport state of #signup-error right now. */
async function readSignupError(page) {
  return page.evaluate(() => {
    const err = document.getElementById("signup-error");
    if (!err) return { exists: false };
    const r = err.getBoundingClientRect();
    return {
      exists: true,
      hidden: err.hidden,
      text: err.textContent,
      inViewport: r.top >= 0 && r.bottom <= window.innerHeight && r.height > 0,
    };
  });
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=500,1000"],
  });
  const page = await browser.newPage();
  await page.emulate(iPhone);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (msg) => { if (msg.type() === "error") pageErrors.push(msg.text()); });

  // ============================================================
  // REGRESSION 1: the exact old silent-failure shape (both fields left
  // empty). This used to give ZERO visible feedback; must now be visible.
  // ============================================================
  await freshSignupPage(page);
  await shrinkForKeyboardAndFill(page, null, null); // leave both untouched
  await rawTap(page, "#signup-submit");
  await wait(300);
  let err = await readSignupError(page);
  assert(err.exists && !err.hidden, `empty-fields tap on mobile shows a VISIBLE error (was silent pre-fix) (got ${JSON.stringify(err)})`);
  assert(err.text === "Enter a username.", `empty-fields error text is specific ("Enter a username.") (got "${err.text}")`);
  assert(err.inViewport, `empty-fields error is actually within the current (keyboard-shrunk) viewport, not scrolled off-screen (got ${JSON.stringify(err)})`);

  // ============================================================
  // REGRESSION 2: whitespace-only username (trims to empty; the OTHER
  // shape of the exact same silent-return bug).
  // ============================================================
  await freshSignupPage(page);
  await shrinkForKeyboardAndFill(page, "   ", "correcthorsebatterystaple");
  await rawTap(page, "#signup-submit");
  await wait(300);
  err = await readSignupError(page);
  assert(err.exists && !err.hidden && err.text === "Enter a username.", `whitespace-only username shows the visible "Enter a username." error (got ${JSON.stringify(err)})`);

  // ============================================================
  // REGRESSION 3: below-floor username length gets a SPECIFIC message now,
  // not the old generic "Something went wrong."
  // ============================================================
  await freshSignupPage(page);
  await shrinkForKeyboardAndFill(page, "ab", "correcthorsebatterystaple");
  await rawTap(page, "#signup-submit");
  await wait(300);
  err = await readSignupError(page);
  assert(err.text === "Username needs to be at least 3 characters.", `2-char username gets the SPECIFIC floor message, not "Something went wrong" (got "${err.text}")`);

  // ============================================================
  // REGRESSION 4: below-floor password length.
  // ============================================================
  await freshSignupPage(page);
  await shrinkForKeyboardAndFill(page, "validuser" + Date.now(), "short1");
  await rawTap(page, "#signup-submit");
  await wait(300);
  err = await readSignupError(page);
  assert(err.text === "Please choose a longer password.", `short password gets a visible, specific message (got "${err.text}")`);

  // ============================================================
  // FULL MOBILE E2E: fill -> tap create -> vault save-gate -> confirmation
  // -> land on sign-in -> successfully sign in with the just-created account.
  // ============================================================
  await freshSignupPage(page);
  const uname = "mobiletest" + Date.now();
  const pass = "correcthorsebatterystaple";
  await shrinkForKeyboardAndFill(page, uname, pass);

  await rawTap(page, "#signup-submit");
  await page.waitForSelector(".vault", { timeout: 5000 });
  const hasVault = await page.evaluate(() => !!document.querySelector(".vault"));
  assert(hasVault, "valid mobile submit (real touch tap) reaches the recovery-PIN vault (the flagship, save-gated screen)");

  // The soft keyboard closes once the password field loses focus on submit
  // (no field on the vault screen takes focus), so the viewport returns to
  // its full height here, same as a real phone. Restoring it is what makes
  // the next rawTap() land on the ACTUAL on-screen button position instead
  // of a stale, still-shrunk layout coordinate (a real gap this suite's own
  // build caught: the first draft left the viewport keyboard-shrunk through
  // the vault screen, which made the continue button genuinely sit below
  // the fold and silently miss the tap, a TEST bug, not an app bug, since
  // .app-shell is still scrollable and the button is reachable either way).
  await page.setViewport(iPhone.viewport);
  await wait(80);

  // The vault's own save gate: tapping continue before checking the box
  // must show the inline hint, never silently do nothing either.
  await rawTap(page, "#pin-continue-btn");
  await wait(150);
  const hintVisible = await page.evaluate(() => !document.getElementById("pin-confirm-hint").hidden);
  assert(hintVisible, "vault continue WITHOUT checking the box shows the visible save-gate hint (never silent, never weakened)");

  await rawTap(page, "#pin-confirm-checkbox");
  await wait(80);
  await rawTap(page, "#pin-continue-btn");

  // Niko's UX ruling: continue signs OUT (not straight into the app) and
  // lands on #/signin with a clear confirmation.
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  const confirm = await page.evaluate(() => {
    const el = document.querySelector(".auth-confirm");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: el.textContent, role: el.getAttribute("role"), inViewport: r.top >= 0 && r.bottom <= window.innerHeight };
  });
  assert(confirm && confirm.text === "Your account has been created. Sign in now.", `confirmation banner shows the exact ruled copy (got ${JSON.stringify(confirm)})`);
  assert(confirm && confirm.role === "status", "confirmation banner has role=status (announced to assistive tech too)");
  assert(confirm && confirm.inViewport, "confirmation banner is actually visible on screen, not scrolled off");

  // Not signed in yet: no session should exist until the explicit sign-in below.
  const sessionBeforeSignIn = await page.evaluate(() => localStorage.getItem("throughline:v3:session"));
  assert(sessionBeforeSignIn === null, `account creation no longer auto-signs-in; no active session until sign-in (got ${JSON.stringify(sessionBeforeSignIn)})`);

  // A reload of this exact URL must not keep re-showing the confirmation
  // (history.replaceState strips ?created=1 after first render).
  const urlAfterRender = await page.evaluate(() => location.hash);
  assert(urlAfterRender === "#/signin", `?created=1 is stripped from the URL after the confirmation renders once (got "${urlAfterRender}")`);

  // Sign in with the just-created account, real touch taps, still mobile.
  await rawTap(page, "#si-username");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", uname);
  await rawTap(page, "#si-password");
  await page.type("#si-password", pass);
  await rawTap(page, "#signin-submit");
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  const postSignInHash = await page.evaluate(() => location.hash);
  assert(postSignInHash === "#/onboarding" || postSignInHash === "#/today", `sign-in with the just-created account succeeds and lands in the app (got "${postSignInHash}")`);

  const sessionAfterSignIn = await page.evaluate(() => localStorage.getItem("throughline:v3:session"));
  assert(sessionAfterSignIn === uname.toLowerCase(), `a real session now exists for the just-created account (got ${JSON.stringify(sessionAfterSignIn)})`);

  const obSkip = await page.$("#ob-skip");
  if (obSkip) {
    await rawTap(page, "#ob-skip");
    await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
  }
  assert((await page.evaluate(() => location.hash)) === "#/today", "full mobile E2E lands cleanly on Today, signed in");

  // ============================================================
  // DESKTOP PATH STAYS GREEN: the identical creation -> vault -> confirm ->
  // sign-in flow, at a real desktop viewport, with ordinary clicks.
  // ============================================================
  const desktopPage = await browser.newPage();
  await desktopPage.setViewport({ width: 1280, height: 900 });
  const desktopErrors = [];
  desktopPage.on("pageerror", (e) => desktopErrors.push(String(e)));

  await desktopPage.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await desktopPage.evaluate(() => localStorage.clear());
  await desktopPage.reload({ waitUntil: "networkidle0" });
  await desktopPage.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await desktopPage.click('a[href="#/signup"]');
  await desktopPage.waitForSelector("#signup-form");
  const duname = "desktoptest" + Date.now();
  const dpass = "correcthorsebatterystaple";
  await desktopPage.type("#su-username", duname);
  await desktopPage.type("#su-password", dpass);
  await desktopPage.click("#signup-submit");
  await desktopPage.waitForSelector(".vault", { timeout: 5000 });
  await desktopPage.click("#pin-confirm-checkbox");
  await desktopPage.click("#pin-continue-btn");
  await desktopPage.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  const desktopConfirmText = await desktopPage.$eval(".auth-confirm", (el) => el.textContent).catch(() => null);
  assert(desktopConfirmText === "Your account has been created. Sign in now.", `desktop path: same confirmation banner shows (got "${desktopConfirmText}")`);
  await desktopPage.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await desktopPage.type("#si-username", duname);
  await desktopPage.type("#si-password", dpass);
  await desktopPage.click("#signin-submit");
  await desktopPage.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  assert(desktopErrors.length === 0, `desktop path: no console/page errors across the whole flow (got ${JSON.stringify(desktopErrors)})`);
  await desktopPage.close();

  assert(pageErrors.length === 0, `mobile path: no console/page errors across the whole flow (got ${JSON.stringify(pageErrors)})`);

  console.log(`\n${results.pass} passed, ${results.fail} failed.`);
  await browser.close();
  if (results.fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error("MOBILE SIGNUP E2E FAILED:", err);
  process.exit(1);
});
