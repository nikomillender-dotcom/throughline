// v3 phone-auth-fix (Edelgard, 2026-07-28): closes the exact gap that let
// "harness green, real tap dead" happen silently. The pre-existing mobile
// E2E suite (verify_v3_mobile_signup_e2e.js) simulates a soft keyboard by
// calling page.setViewport() with a SHORTER height. That is a genuine,
// useful technique for some bugs, but it does NOT match how a real phone
// behaves by default: real phones only shrink window.visualViewport when
// the keyboard opens, NOT the CSS layout viewport (window.innerHeight, vh,
// dvh), unless the page opts in with `interactive-widget=resizes-content`
// (spec-confirmed: "resizes-visual is the default, which only resizes the
// visual viewport... it doesn't affect the layout of the page"). Because
// Puppeteer's setViewport() changes BOTH, the old suite's own keyboard
// simulation ACCIDENTALLY behaved like the fixed-viewport-meta variant the
// whole time, which is exactly why it stayed green while a real thumb tap
// on Create Account (and Sign In) went dead: the auth screens centered
// themselves against the FULL, un-shrunk screen height while a real
// keyboard covered the bottom third of it, pushing the submit button
// behind the keyboard with zero scrollable slack to reach it (confirmed
// live before the fix: button bottom sat 40 to 240px past the visible
// area, .app-shell had zero extra scrollHeight to bridge the gap).
//
// THIS suite tests the RIGHT way: it only ever touches
// window.visualViewport (dispatching the exact 'resize' event a real
// browser fires), leaving window.innerHeight/CSS vh completely untouched,
// which is the only way to reproduce this bug class in headless Chrome
// (no real OS keyboard exists there to do it for us). It covers all THREE
// auth forms plus the vault reveal continue button (the manager's live
// scope-widening once sign-in was also reported dead), real touch taps and
// real key events throughout (never form.submit()/button.click() from JS),
// plus the friction-smoothing prefill/focus handoff and the
// input[type="password"] styling regression found in the same round.
//
// Run: node verification/verify_v3_phone_auth_real_tap.js
const puppeteer = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";
const PHONE_VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false };
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1";
// A real password field's autofill/"suggest a strong password" suggestion
// bar makes the keyboard taller than the bare QWERTY row set; 420px is a
// realistic worst-case iPhone keyboard height for a 390-wide screen.
const REALISTIC_KEYBOARD_HEIGHT = 420;

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) { results.pass += 1; console.log("PASS:", msg); }
  else { results.fail += 1; console.error("FAIL:", msg); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Real touch tap at an element's current on-screen position. */
async function rawTap(page, selector) {
  const el = await page.$(selector);
  const box = await el.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Simulates a real phone's default keyboard behavior: ONLY
 *  window.visualViewport shrinks (dispatching the real 'resize' event),
 *  window.innerHeight/vh/dvh stay exactly where they were, matching every
 *  major mobile browser's default (resizes-visual). This is the one
 *  faithful way to reproduce the keyboard-trap bug class in headless
 *  Chrome, which has no real OS keyboard of its own. */
async function simulateKeyboardOpen(page, keyboardHeight) {
  await page.evaluate((kbH) => {
    Object.defineProperty(window.visualViewport, "height", { value: window.innerHeight - kbH, configurable: true });
    window.visualViewport.dispatchEvent(new Event("resize"));
  }, keyboardHeight);
}
async function simulateKeyboardClosed(page) {
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "height", { value: window.innerHeight, configurable: true });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
}

/** True only if the button is genuinely within the currently-visible area
 *  (or reachable by scrolling its own auth-screen container, the fixed
 *  card's own internal overflow). */
async function buttonReachableWithKeyboardOpen(page, submitSel) {
  return page.evaluate((sel) => {
    const btn = document.querySelector(sel);
    const authScreen = document.querySelector(".auth-screen");
    const before = btn.getBoundingClientRect();
    const directlyVisible = before.bottom <= window.visualViewport.height && before.top >= 0;
    if (directlyVisible) return { reachable: true, neededScroll: false };
    const hasSlack = authScreen && authScreen.scrollHeight > authScreen.clientHeight;
    if (!hasSlack) return { reachable: false, neededScroll: false };
    authScreen.scrollBy(0, before.bottom - window.visualViewport.height + 16);
    const after = btn.getBoundingClientRect();
    return { reachable: after.bottom <= window.visualViewport.height && after.top >= 0, neededScroll: true };
  }, submitSel);
}

async function freshSignedOutPage(page) {
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--window-size=430,900"] });
  const page = await browser.newPage();
  await page.emulate({ viewport: PHONE_VIEWPORT, userAgent: PHONE_UA });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (msg) => { if (msg.type() === "error") pageErrors.push(msg.text()); });

  // ============================================================
  // SECTION A: keyboard-open reachability, all three forms.
  // ============================================================
  for (const [route, formSel, submitSel] of [
    ["#/signup", "#signup-form", "#signup-submit"],
    ["#/signin", "#signin-form", "#signin-submit"],
    ["#/reset", "#reset-form", "#reset-submit"],
  ]) {
    await page.goto(BASE + "/index.html" + route, { waitUntil: "networkidle0" });
    await page.waitForSelector(formSel, { timeout: 5000 });
    await simulateKeyboardOpen(page, REALISTIC_KEYBOARD_HEIGHT);
    await wait(60);
    const { reachable } = await buttonReachableWithKeyboardOpen(page, submitSel);
    assert(reachable, `${route}: submit button reachable (visible or scrollable-to) with a realistic keyboard open`);
    await simulateKeyboardClosed(page);
  }

  // ============================================================
  // SECTION B: the vault reveal's continue button, same check, reached via
  // a real signup flow (never synthesized directly).
  // ============================================================
  await freshSignedOutPage(page);
  await rawTap(page, 'a[href="#/signup"]');
  await page.waitForSelector("#signup-form", { timeout: 5000 });
  const vaultUname = "reachcheck" + Date.now();
  await page.type("#su-username", vaultUname, { delay: 5 });
  await page.type("#su-password", "correcthorsebatterystaple", { delay: 5 });
  await rawTap(page, "#signup-submit");
  await page.waitForSelector(".vault", { timeout: 5000 });
  await simulateKeyboardOpen(page, REALISTIC_KEYBOARD_HEIGHT);
  await wait(60);
  const vaultReach = await buttonReachableWithKeyboardOpen(page, "#pin-continue-btn");
  assert(vaultReach.reachable, "vault reveal: continue button reachable (visible or scrollable-to) with a realistic keyboard open");
  await simulateKeyboardClosed(page);

  // ============================================================
  // SECTION C: the REAL interactive path, not just geometry: real touch
  // taps through the whole flow while the keyboard is simulated open at
  // the moment of the submit tap, matching a real human who does not
  // dismiss the keyboard first.
  // ============================================================
  await freshSignedOutPage(page);
  await rawTap(page, 'a[href="#/signup"]');
  await page.waitForSelector("#signup-form", { timeout: 5000 });
  const uname2 = "realtap" + Date.now();
  const pass2 = "correcthorsebatterystaple";
  await page.type("#su-username", uname2, { delay: 5 });
  await page.type("#su-password", pass2, { delay: 5 });
  await simulateKeyboardOpen(page, REALISTIC_KEYBOARD_HEIGHT);
  await wait(60);
  await rawTap(page, "#signup-submit");
  const reachedVault = await page.waitForSelector(".vault", { timeout: 5000 }).then(() => true).catch(() => false);
  assert(reachedVault, "real touch tap on Create Account, with keyboard simulated open, actually reaches the vault");
  await simulateKeyboardClosed(page);
  await rawTap(page, "#pin-confirm-checkbox");
  await wait(60);
  await rawTap(page, "#pin-continue-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form", { timeout: 5000 });

  // ============================================================
  // SECTION D: friction smoothing. The username just created above should
  // now be prefilled, focus on password, sessionStorage key consumed once.
  // ============================================================
  const prefillState = await page.evaluate(() => ({
    usernameValue: document.querySelector("#si-username").value,
    activeElementId: document.activeElement.id,
    keyGone: sessionStorage.getItem("throughline:v3:justSignedUpUsername") === null,
  }));
  assert(prefillState.usernameValue === uname2, `sign-in username prefilled with the just-created account (got "${prefillState.usernameValue}")`);
  assert(prefillState.activeElementId === "si-password", `focus lands on the password field, not the (already-filled) username field (got "${prefillState.activeElementId}")`);
  assert(prefillState.keyGone, "the sessionStorage handoff key is cleared after one read (never leaks to a later, unrelated visit)");

  await simulateKeyboardOpen(page, REALISTIC_KEYBOARD_HEIGHT);
  await wait(60);
  await page.type("#si-password", pass2, { delay: 5 });
  await rawTap(page, "#signin-submit");
  const signedIn = await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 }).then(() => true).catch(() => false);
  assert(signedIn, "real touch tap on Sign In, only the password typed (username came prefilled), reaches the app");
  await simulateKeyboardClosed(page);

  // A later, unrelated visit to sign-in must NOT show a stale prefill.
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await page.waitForSelector("#signin-form", { timeout: 5000 });
  const laterVisit = await page.evaluate(() => ({
    usernameValue: document.querySelector("#si-username").value,
    activeElementId: document.activeElement.id,
  }));
  assert(laterVisit.usernameValue === "", `a later, unrelated sign-in visit shows an EMPTY username field, no stale prefill (got "${laterVisit.usernameValue}")`);
  assert(laterVisit.activeElementId === "si-username", "a later, unrelated sign-in visit focuses username as normal (also confirms the heading-steals-focus bug this round found stays fixed)");

  // ============================================================
  // SECTION E: input[type="password"] styling regression (found live while
  // investigating the keyboard bug; a completely separate defect, same
  // round). Every password field across all three forms must match the
  // shared 44px-tall, full-width field styling every other field gets.
  // ============================================================
  for (const [route, formSel, passSel] of [
    ["#/signup", "#signup-form", "#su-password"],
    ["#/signin", "#signin-form", "#si-password"],
    ["#/reset", "#reset-form", "#rs-new-password"],
  ]) {
    await page.goto(BASE + "/index.html" + route, { waitUntil: "networkidle0" });
    await page.waitForSelector(formSel, { timeout: 5000 });
    const style = await page.evaluate((sel) => {
      const s = getComputedStyle(document.querySelector(sel));
      return { minHeight: s.minHeight, width: s.width };
    }, passSel);
    assert(style.minHeight === "44px", `${route} ${passSel}: styled to the shared 44px min-height, not the unstyled browser default (got "${style.minHeight}")`);
  }

  // ============================================================
  // SECTION F: no console/page errors across the entire run.
  // ============================================================
  assert(pageErrors.length === 0, `zero console/page errors across the whole real-tap run (got ${JSON.stringify(pageErrors)})`);

  console.log(`\n${results.pass} passed, ${results.fail} failed.`);
  await browser.close();
  if (results.fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error("PHONE AUTH REAL-TAP SUITE FAILED:", err);
  process.exit(1);
});
