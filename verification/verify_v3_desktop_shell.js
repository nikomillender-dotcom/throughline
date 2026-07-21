// Desktop shell regression suite (Edelgard, v3 desktop-fix round,
// 2026-07-21). Niko's first real desktop trial of v3 found FOUR real shell
// defects, all traced to the SHARED chrome every route renders through
// (#desktop-body > #nav-wrap + #desktop-list-rail + .app-shell), which is
// exactly why this suite sweeps EVERY route the brief named rather than
// asserting once on Today:
//
//   D1: .rail-nav (the desktop left rail) collapsed to its own content
//       height (~495px of a 1440px-tall viewport) instead of filling the
//       shell, because its parent #nav-wrap was never a flex container.
//   D2: .app-shell's desktop override zeroed margin-left only, leaving
//       margin-right at "auto", so ALL the leftover width past the 720px
//       cap piled up on the right: the spine sat flush against the rail
//       with a huge dead gutter, not the "calm centered spine, rails
//       balanced" frontend-spec-v3.md section 5 asks for.
//   D3: the shipped PHONE header (#app-header-wrap: wordmark + sync-chip
//       slot) rendered at every width except onboarding, so "Throughline"
//       and the sync status both appeared TWICE at desktop width (once
//       from the rail, once from the leftover phone header).
//   D4: settings.userName's real, honest v1/v2-era default ("You") was
//       never seeded from the account's own username at signup, despite
//       THL-CONTRACT-v3's own AccountInfo.username comment saying it
//       should be; the greeting interpolated the placeholder as if it
//       were a real name ("Here's what's due, You.").
//
// Every check below reads real geometry/computed style/text content, not
// class names or display-mode alone: a bare `display` readout on
// .rail-nav stayed green on the BROKEN pre-fix layout too (it really was
// display:flex, just collapsed in height), which is exactly the class of
// weak assertion the fix round's own gate calls out to strengthen.
//
// Prerequisites: front-end dev server running (node server.js, port 5175).
// Run:  node verification/verify_v3_desktop_shell.js
const puppeteer = require("puppeteer-core");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = process.env.THROUGHLINE_FRONTEND || "http://localhost:5175";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const errors = [];
function check(label, ok) {
  results.push({ label, ok });
  console.log(ok ? "PASS" : "FAIL", "-", label);
  if (!ok) process.exitCode = 1;
}

/** Reads the shell geometry any route can be checked against. */
async function readShellGeometry(page) {
  return page.evaluate(() => {
    const rail = document.querySelector(".rail-nav");
    const shell = document.querySelector(".app-shell");
    const headerWrap = document.getElementById("app-header-wrap");
    const listRail = document.getElementById("desktop-list-rail");
    const railRect = rail.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();
    const listRailRect = listRail ? listRail.getBoundingClientRect() : null;
    const leftEdge = listRailRect && listRailRect.width > 0 ? listRailRect.right : railRect.right;
    // Count real, on-page occurrences of the wordmark text, scoped to
    // elements that are actually rendered (offsetParent !== null), so a
    // display:none duplicate (still in the DOM by this app's own "always
    // both, CSS picks" convention) never counts as a second visible brand.
    const wordmarkNodes = Array.from(document.querySelectorAll(".rail-nav__wordmark, .wordmark"))
      .filter((el) => el.offsetParent !== null && el.textContent.includes("Throughline"));
    return {
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      railHeight: railRect.height,
      headerWrapDisplay: getComputedStyle(headerWrap).display,
      shellLeftGap: shellRect.left - leftEdge,
      shellRightGap: window.innerWidth - shellRect.right,
      visibleWordmarkCount: wordmarkNodes.length,
    };
  });
}

function assertShellGeometry(routeLabel, g) {
  check(`${routeLabel}: rail-nav fills the full viewport height (D1)`, Math.abs(g.railHeight - g.innerHeight) <= 2);
  check(`${routeLabel}: the shipped phone header is hidden, no duplicate chrome (D3)`, g.headerWrapDisplay === "none");
  check(`${routeLabel}: exactly one visible "Throughline" wordmark (D3)`, g.visibleWordmarkCount === 1);
  check(`${routeLabel}: .app-shell is balanced (not flush-left with a dead gutter) (D2)`, Math.abs(g.shellLeftGap - g.shellRightGap) <= 2);
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=2560,1440"],
    defaultViewport: { width: 2560, height: 1440 },
  });
  const page = await browser.newPage();
  page.on("console", (msg) => { if (msg.type() === "error") errors.push("console: " + msg.text()); });
  page.on("pageerror", (err) => errors.push("pageerror: " + err.message));

  const uname = await bootSignedIn(page, BASE, "shell");

  // ---- D4: a BRAND NEW signup must never show the "You" placeholder ----
  await wait(300);
  let greeting = await page.$eval(".greeting", (el) => el.textContent).catch(() => "");
  check("fresh signup: greeting shows the real username, not the unset placeholder (D4)", greeting.includes(uname.slice(0, 8)) && !/,\s*You\.?\s*$/.test(greeting));

  // ---- Real content so master-detail cards have something to show ----
  await page.evaluate(() => { location.hash = "#/partners/new"; });
  await wait(300);
  await page.type("#f-org", "Shell Sweep Org");
  await page.evaluate(() => document.getElementById("save-btn")?.click());
  await wait(400);

  await page.evaluate(() => { location.hash = "#/events/new"; });
  await wait(300);
  await page.type("#ev-name", "Shell Sweep Event");
  await page.evaluate((el) => { document.getElementById("ev-date").value = "2026-08-20"; }, null);
  const prongBox = await page.$('input[name="ev-prong"]');
  if (prongBox) await prongBox.click();
  await page.evaluate(() => document.getElementById("ev-save-btn")?.click());
  await wait(400);

  // ---- The sweep: every screen the brief named, signed in ----
  await page.evaluate(() => { location.hash = "#/today"; });
  await wait(350);
  assertShellGeometry("Today", await readShellGeometry(page));
  greeting = await page.$eval(".greeting", (el) => el.textContent).catch(() => "");
  check("Today: greeting never reads the bare placeholder pattern (D4)", !/,\s*You\.?\s*$/.test(greeting));

  await page.evaluate(() => { location.hash = "#/partners"; });
  await wait(350);
  assertShellGeometry("Partners (list)", await readShellGeometry(page));

  const partnerHref = await page.evaluate(() => {
    const link = document.querySelector("#desktop-list-rail a.listrow__link");
    return link ? link.getAttribute("href") : null;
  });
  check("Partners: a real partner card link exists in the list rail", !!partnerHref);
  if (partnerHref) {
    await page.evaluate((h) => { location.hash = h; }, partnerHref);
    await wait(350);
    assertShellGeometry("Partners (card)", await readShellGeometry(page));
  }

  await page.evaluate(() => { location.hash = "#/events"; });
  await wait(350);
  assertShellGeometry("Events (list)", await readShellGeometry(page));

  const eventHref = await page.evaluate(() => {
    const link = document.querySelector('#desktop-list-rail a[href^="#/events/"]');
    return link ? link.getAttribute("href") : null;
  });
  check("Events: a real event card link exists in the list rail", !!eventHref);
  if (eventHref) {
    await page.evaluate((h) => { location.hash = h; }, eventHref);
    await wait(350);
    assertShellGeometry("Events (card)", await readShellGeometry(page));
  }

  await page.evaluate(() => { location.hash = "#/log"; });
  await wait(350);
  assertShellGeometry("Archive", await readShellGeometry(page));

  await page.evaluate(() => { location.hash = "#/settings"; });
  await wait(350);
  assertShellGeometry("Settings (landing)", await readShellGeometry(page));

  await page.evaluate(() => { location.hash = "#/settings/account"; });
  await wait(350);
  assertShellGeometry("Settings (account)", await readShellGeometry(page));

  // ---- Auth screens (signed OUT): #nav-wrap/#desktop-list-rail are empty,
  // but .app-shell's own centering fix (D2) still applies, since it is the
  // one visible child left in the row; the wordmark check is skipped here
  // (the rail wordmark does not exist signed-out, only the auth card's
  // own, which the geometry helper does not special-case). ----
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await wait(300);
  const authGeom = await page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    const shellRect = shell.getBoundingClientRect();
    return { shellLeftGap: shellRect.left, shellRightGap: window.innerWidth - shellRect.right };
  });
  check("Sign-in screen: the auth card is horizontally centered (D2 shares .app-shell)", Math.abs(authGeom.shellLeftGap - authGeom.shellRightGap) <= 2);

  await page.click('a[href="#/signup"]');
  await wait(300);
  const signupGeom = await page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    const shellRect = shell.getBoundingClientRect();
    return { shellLeftGap: shellRect.left, shellRightGap: window.innerWidth - shellRect.right };
  });
  check("Sign-up screen: the auth card is horizontally centered (D2 shares .app-shell)", Math.abs(signupGeom.shellLeftGap - signupGeom.shellRightGap) <= 2);

  // ---- The recovery-PIN vault (beat 2 of signup) ----
  const vaultUser = "shellvault" + Date.now();
  await page.type("#su-username", vaultUser);
  await page.type("#su-password", "correcthorsebatterystaple");
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await wait(300);
  const vaultGeom = await page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    const shellRect = shell.getBoundingClientRect();
    return { shellLeftGap: shellRect.left, shellRightGap: window.innerWidth - shellRect.right };
  });
  check("Recovery-PIN vault: horizontally centered (D2 shares .app-shell)", Math.abs(vaultGeom.shellLeftGap - vaultGeom.shellRightGap) <= 2);

  // ---- D4 repair path: an account created BEFORE this fix shipped (like
  // Niko's own live trial account) must self-heal on its very next boot,
  // not stay stuck on the placeholder forever. ----
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.type("#si-username", vaultUser);
  await page.type("#si-password", "correcthorsebatterystaple");
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  const obSkip = await page.$("#ob-skip");
  if (obSkip) { await obSkip.click(); await wait(200); }

  await page.evaluate(() => {
    const raw = localStorage.getItem("throughline:v1:store");
    const state = JSON.parse(raw);
    state.settings.userName = "You"; // simulate a pre-fix account
    localStorage.setItem("throughline:v1:store", JSON.stringify(state));
  });
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
  await wait(400);
  const healedGreeting = await page.$eval(".greeting", (el) => el.textContent).catch(() => "");
  check(
    "D4 repair: an account forced back to the placeholder self-heals to the real username on next boot",
    healedGreeting.includes(vaultUser.slice(0, 8)) && !/,\s*You\.?\s*$/.test(healedGreeting)
  );

  // ---- A user who deliberately types "You" as their display name (real
  // free text, INV-8 allows it) does NOT get silently overwritten within
  // the SAME session: repairPlaceholderUserName only ever runs from
  // boot()/subscribeAuth, never from the generic settings-save path, so
  // saving "You" here must stick until the next boot. (A NEXT reload/
  // sign-in reverting it is a named, accepted limitation, not asserted
  // here as fixed; see app.js's own comment on repairPlaceholderUserName.) ----
  await page.evaluate(() => { location.hash = "#/settings/name"; });
  await wait(300);
  const nameInput = await page.$("#name-input");
  if (nameInput) {
    await nameInput.click();
    await page.keyboard.down("Control");
    await page.keyboard.press("A");
    await page.keyboard.up("Control");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("You");
    await page.keyboard.press("Tab"); // fires the input's own `change` listener, its real save trigger
    await wait(300);
    await page.evaluate(() => { location.hash = "#/today"; });
    await wait(350);
    const sameSessionGreeting = await page.$eval(".greeting", (el) => el.textContent).catch(() => "");
    check(
      "A deliberate 'You' display name is not stomped within the same session",
      sameSessionGreeting.includes("You")
    );
  }

  // ---- Phone width: prove the desktop-only fixes cannot leak backward ----
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await wait(300);
  const phoneGeom = await page.evaluate(() => ({
    headerWrapDisplay: getComputedStyle(document.getElementById("app-header-wrap")).display,
    tabbarDisplay: getComputedStyle(document.querySelector(".tabbar")).display,
    railDisplay: getComputedStyle(document.querySelector(".rail-nav")).display,
  }));
  check("Phone width: the shipped header is still visible (D3 fix is desktop-only)", phoneGeom.headerWrapDisplay !== "none");
  check("Phone width: the tab bar is still visible (zero phone regression)", phoneGeom.tabbarDisplay === "flex");
  check("Phone width: the rail nav is still hidden (zero phone regression)", phoneGeom.railDisplay === "none");

  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed. Page errors: ${errors.length}`);
  if (errors.length) { console.log("Errors:", errors); process.exitCode = 1; }

  await browser.close();
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
