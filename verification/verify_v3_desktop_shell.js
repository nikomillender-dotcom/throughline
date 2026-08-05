// Desktop shell regression suite (Edelgard).
//
// v3 desktop-fix round (2026-07-21) found FOUR real shell defects from
// Niko's FIRST desktop trial, all traced to the SHARED chrome every route
// renders through (#desktop-body > #nav-wrap + #desktop-list-rail +
// .app-shell), which is exactly why this suite sweeps EVERY route the brief
// names rather than asserting once on Today:
//
//   D1: .rail-nav (the desktop left rail) collapsed to its own content
//       height instead of filling the shell, because its parent #nav-wrap
//       was never a flex container. STILL CHECKED below (untouched by this
//       round's changes).
//   D2: RETIRED as a check this round. The old fix restored SYMMETRIC
//       centering (both margins auto); Niko's v3 DESKTOP-STRETCH ruling
//       (2026-07-24, see below) explicitly OVERRULES that centered-spine
//       design in favor of a wide, LEFT-ANCHORED shell. The checks that
//       used to assert "left gap equals right gap" would now FAIL on
//       purpose on every correct desktop screen; they are replaced below by
//       checks that assert the NEW left-anchored geometry instead. Auth and
//       onboarding are the one deliberate exception (ruling item 6) and DO
//       keep a "gap equals gap" style check, further down.
//   D3: the shipped PHONE header rendered at every width except onboarding,
//       duplicating the wordmark and sync status. STILL CHECKED below
//       (untouched by this round's changes).
//   D4: settings.userName's placeholder default ("You") was never seeded
//       from the account's own username. STILL CHECKED below (untouched by
//       this round's changes).
//
// v3 DESKTOP-STRETCH round (Edelgard, 2026-07-24): Niko reviewed a real
// 2560x1440 screenshot of the D1-D4 fix, marked it up by hand, and issued a
// direct design ruling that OVERRULES frontend-spec-v3.md section 5's "calm
// 720px centered spine." The checks this round adds/replaces encode that
// ruling as real geometry, not class names or eyeballed screenshots:
//
//   Ruling 1: the shell goes wide and FLUID, capped at --shell-max-width
//       (1700px), instead of a fixed 720px.
//   Ruling 2: the shell is LEFT-ANCHORED (a fixed 48px gutter past the rail/
//       list-rail), not centered; the old "dead gutter" is gone because the
//       leftover width now goes INTO the shell instead of sitting empty
//       beside it.
//   Ruling 3: prose text (paragraphs, help text) caps at ~70 characters per
//       line even inside the wide shell; NOT directly geometry-tested here
//       (a `ch`-unit cap is awkward to assert in device pixels reliably
//       across fonts), so this one is confirmed by screenshot review
//       instead (see the report). Cards/rows/grids are deliberately NOT
//       capped, per Niko's own words.
//   Ruling 4: Today's context rail (.today-grid__aside) widens to ~320px
//       and lands flush against the shell's own right edge.
//   Ruling 5: the contextual "Log an interaction"-family button anchors to
//       the rail's bottom (previously it sat right under the nav items,
//       with a big dead gap before the account chip), generously sized, and
//       is now present on EVERY named app screen, including Settings
//       (previously null there).
//   Ruling 6: auth screens (sign in / sign up / reset / the recovery-PIN
//       vault reveal) and onboarding keep the ORIGINAL centered-card look.
//
// v3 ARCHIVE-CAP round (Edelgard, 2026-08-05): Niko-approved taste call N1,
// flagged in the desktop-stretch report above. Ruling 1/2 let Archive's
// list rows stretch across the WHOLE wide shell (Archive shares the
// :has(> .filter-row) exemption with the search/filter chips above it,
// since those DO need the full width), but a populated row's own
// justify-content: space-between then stranded its little info button
// almost 1200px from the title, reading as broken rather than spacious.
// Fixed with a cap on the ROW itself (--log-row-max-width, 860px, inside
// Niko's approved 720 to 900px range), left-anchored, not the shell or the
// filter chrome above it. The check below seeds one real archived entry
// (a blank Archive has no .log-row to measure) and reads the SAME real
// geometry discipline as every other check in this file.
//
// Every check below reads real geometry/computed style/text content, not
// class names or display-mode alone, the same discipline the D1-D4 checks
// already established (a bare `display` readout stays green on plenty of
// broken layouts; a real getBoundingClientRect readout does not lie).
//
// Prerequisites: front-end dev server running (node server.js, port 5175).
// Run:  node verification/verify_v3_desktop_shell.js
const puppeteer = require("puppeteer-core");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = process.env.THROUGHLINE_FRONTEND || "http://localhost:5175";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Mirrors tokens.css's --shell-max-width / --shell-left-gutter / --list-
// rail-width. Kept as plain numbers here (not read live from the page)
// because the whole point of this suite is to prove the RENDERED pixels
// match the ruling's own numbers, not to prove the CSS file matches itself.
const SHELL_MAX_WIDTH = 1700;
const SHELL_LEFT_GUTTER = 48;
const ASIDE_WIDTH = 320;
const LOG_ROW_MAX_WIDTH = 860; // mirrors tokens.css's --log-row-max-width (N1 fix)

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
    const contextualBtn = document.getElementById("rail-contextual-btn");
    const accountChip = document.querySelector(".rail-nav__account");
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
      railTop: railRect.top,
      railBottom: railRect.bottom,
      headerWrapDisplay: getComputedStyle(headerWrap).display,
      shellLeft: shellRect.left,
      shellWidth: shellRect.width,
      leftEdge,
      visibleWordmarkCount: wordmarkNodes.length,
      hasContextualBtn: !!contextualBtn,
      contextualHeight: contextualBtn ? contextualBtn.getBoundingClientRect().height : 0,
      contextualTop: contextualBtn ? contextualBtn.getBoundingClientRect().top : null,
      contextualBottom: contextualBtn ? contextualBtn.getBoundingClientRect().bottom : null,
      accountTop: accountChip ? accountChip.getBoundingClientRect().top : null,
    };
  });
}

function assertShellGeometry(routeLabel, g) {
  check(`${routeLabel}: rail-nav fills the full viewport height (D1)`, Math.abs(g.railHeight - g.innerHeight) <= 2);
  check(`${routeLabel}: the shipped phone header is hidden, no duplicate chrome (D3)`, g.headerWrapDisplay === "none");
  check(`${routeLabel}: exactly one visible "Throughline" wordmark (D3)`, g.visibleWordmarkCount === 1);

  // Ruling item 2: left-anchored, not centered. The shell's own left edge
  // (its margin/border box) sits a fixed 48px past whatever is immediately
  // to its left (the rail nav, or the list rail when one is present).
  check(
    `${routeLabel}: shell's left edge sits at rail width + ~48px, left-anchored not centered (ruling item 2)`,
    Math.abs((g.shellLeft - g.leftEdge) - SHELL_LEFT_GUTTER) <= 2
  );

  // Ruling item 1: wide and fluid, capped at --shell-max-width (1700px).
  // "Fluid" means the shell fills whatever space is actually left after
  // the rail/list-rail and the fixed gutter, up to that cap, never past it
  // and never short of it either (the old test would have called a shell
  // stuck at 720px here a PASS; this one calls it a FAIL, on purpose).
  const available = g.innerWidth - g.leftEdge - SHELL_LEFT_GUTTER;
  const expectedWidth = Math.min(available, SHELL_MAX_WIDTH);
  check(
    `${routeLabel}: shell width matches the new wide/fluid cap, min(available, 1700px) (ruling item 1)`,
    Math.abs(g.shellWidth - expectedWidth) <= 3
  );

  // Ruling item 5: present on every named screen (Settings used to be
  // null), generously sized, anchored at the rail's bottom directly above
  // the account chip (not clustered up near the nav items the way the OLD
  // layout put it).
  check(`${routeLabel}: the contextual action button is present (ruling item 5)`, g.hasContextualBtn);
  if (g.hasContextualBtn) {
    check(`${routeLabel}: contextual button is generously sized (>=48px tall)`, g.contextualHeight >= 48);
    const railMid = g.railTop + (g.railBottom - g.railTop) * 0.5;
    check(
      `${routeLabel}: contextual button sits in the bottom half of the rail, not up by the nav items (ruling item 5)`,
      g.contextualTop > railMid
    );
    if (g.accountTop !== null) {
      check(
        `${routeLabel}: contextual button sits directly above the account chip, one bottom-anchored group (ruling item 5)`,
        Math.abs(g.accountTop - g.contextualBottom) <= 30
      );
    }
  }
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

  // Ruling item 4: Today's context rail widens to ~320px and lands flush
  // against the shell's own right edge (not the viewport's right edge).
  const asideGeom = await page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    const aside = document.querySelector(".today-grid__aside");
    if (!aside) return null;
    const shellRect = shell.getBoundingClientRect();
    const asideRect = aside.getBoundingClientRect();
    const shellPaddingRight = parseFloat(getComputedStyle(shell).paddingRight) || 0;
    return { width: asideRect.width, gapFromShellRight: shellRect.right - asideRect.right, shellPaddingRight };
  });
  check("Today: context rail widened to ~320px (ruling item 4)", !!asideGeom && Math.abs(asideGeom.width - ASIDE_WIDTH) <= 2);
  check(
    "Today: context rail's right edge lands at the shell's own right edge, not the viewport's (ruling item 4)",
    !!asideGeom && Math.abs(asideGeom.gapFromShellRight - asideGeom.shellPaddingRight) <= 3
  );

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

  // ---- N1 fix (v3 archive-cap round): a blank Archive has no .log-row to
  // measure, so seed one real logged activity first, the same "Log an
  // activity" flow a real user takes. ----
  await page.evaluate(() => { location.hash = "#/activity/new"; });
  await wait(300);
  await page.waitForSelector("#act-form");
  await page.type("#act-title", "Archive Cap Sweep Activity");
  await page.evaluate(() => document.querySelector("#act-form button[type=submit]")?.click());
  await page.waitForFunction(() => location.hash === "#/log", { timeout: 5000 });
  await wait(350);
  const logRowGeom = await page.evaluate(() => {
    const row = document.querySelector(".log-row");
    const filterRow = document.querySelector(".filter-row");
    const shell = document.querySelector(".app-shell");
    if (!row || !filterRow || !shell) return null;
    const rowRect = row.getBoundingClientRect();
    const filterRect = filterRow.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();
    return {
      rowWidth: rowRect.width,
      rowLeft: rowRect.left,
      shellContentLeft: shellRect.left + (parseFloat(getComputedStyle(shell).paddingLeft) || 0),
      filterWidth: filterRect.width,
    };
  });
  check("Archive: a populated .log-row exists to measure (N1 fix)", !!logRowGeom);
  if (logRowGeom) {
    check(
      `Archive: populated row is capped at the new readable max, not stretched to the full shell (N1 fix, <= ${LOG_ROW_MAX_WIDTH}px)`,
      logRowGeom.rowWidth <= LOG_ROW_MAX_WIDTH + 2
    );
    check(
      "Archive: the row stays left-anchored inside the wide shell, no centering introduced (N1 fix)",
      Math.abs(logRowGeom.rowLeft - logRowGeom.shellContentLeft) <= 1
    );
    check(
      "Archive: the filter chrome above the row is untouched, still full shell width (N1 fix scope check)",
      logRowGeom.filterWidth > LOG_ROW_MAX_WIDTH
    );
  }

  await page.evaluate(() => { location.hash = "#/settings"; });
  await wait(350);
  assertShellGeometry("Settings (landing)", await readShellGeometry(page));
  // Settings used to be the one named screen with NO contextual action at
  // all (computeContextualAction returned null); ruling item 5 requires it
  // present here too. assertShellGeometry above already checks presence +
  // size + position; this confirms it carries real, non-empty label text
  // (reusing the frozen "Log an interaction" copy, app.js), not just an
  // empty shell of a button.
  const settingsContextualLabel = await page.$eval("#rail-contextual-label", (el) => el.textContent.trim()).catch(() => "");
  check("Settings: contextual button now has real label text, was entirely absent before this round (ruling item 5)", settingsContextualLabel.length > 0);

  await page.evaluate(() => { location.hash = "#/settings/account"; });
  await wait(350);
  assertShellGeometry("Settings (account)", await readShellGeometry(page));

  // ---- Auth screens (signed OUT): #nav-wrap/#desktop-list-rail are empty,
  // and ruling item 6 keeps the ORIGINAL centered-card look here (the one
  // deliberate exception to the wide/left-anchored ruling), enforced by
  // #desktop-body.center-shell (base.css) which app.js toggles on for
  // every signed-out route. Checked as real centering (gap equals gap) AND
  // the narrower --content-panel-width cap, not the wide ruling's numbers. ----
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await wait(300);
  const readAuthGeom = () => page.evaluate(() => {
    const body = document.getElementById("desktop-body");
    const shell = document.querySelector(".app-shell");
    const shellRect = shell.getBoundingClientRect();
    return {
      shellLeftGap: shellRect.left,
      shellRightGap: window.innerWidth - shellRect.right,
      shellWidth: shellRect.width,
      hasCenterShellClass: body.classList.contains("center-shell"),
    };
  });
  const authGeom = await readAuthGeom();
  check("Sign-in screen: #desktop-body carries the center-shell class (ruling item 6)", authGeom.hasCenterShellClass);
  check("Sign-in screen: the auth card is horizontally centered (ruling item 6)", Math.abs(authGeom.shellLeftGap - authGeom.shellRightGap) <= 2);
  check("Sign-in screen: shell keeps the OLD narrower 720px cap, not the new wide ruling (ruling item 6)", authGeom.shellWidth <= 722);

  await page.click('a[href="#/signup"]');
  await wait(300);
  const signupGeom = await readAuthGeom();
  check("Sign-up screen: #desktop-body carries the center-shell class (ruling item 6)", signupGeom.hasCenterShellClass);
  check("Sign-up screen: the auth card is horizontally centered (ruling item 6)", Math.abs(signupGeom.shellLeftGap - signupGeom.shellRightGap) <= 2);

  // ---- The recovery-PIN vault (beat 2 of signup) ----
  const vaultUser = "shellvault" + Date.now();
  await page.type("#su-username", vaultUser);
  await page.type("#su-password", "correcthorsebatterystaple");
  await page.evaluate(() => document.getElementById("signup-submit")?.click());
  await page.waitForSelector(".pindisp", { timeout: 5000 });
  await wait(300);
  const vaultGeom = await readAuthGeom();
  check("Recovery-PIN vault: horizontally centered (ruling item 6)", Math.abs(vaultGeom.shellLeftGap - vaultGeom.shellRightGap) <= 2);

  // ---- D4 repair path: an account created BEFORE this fix shipped (like
  // Niko's own live trial account) must self-heal on its very next boot,
  // not stay stuck on the placeholder forever. ----
  await page.click("#pin-confirm-checkbox");
  await page.evaluate(() => document.getElementById("pin-continue-btn")?.click());
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", vaultUser);
  await page.type("#si-password", "correcthorsebatterystaple");
  await page.evaluate(() => document.getElementById("signin-submit")?.click());
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });

  // ---- Ruling item 6 also covers onboarding: check centering BEFORE
  // skipping it, since skipping navigates straight past this screen. ----
  if ((await page.evaluate(() => location.hash)) === "#/onboarding") {
    await wait(300);
    const onboardGeom = await readAuthGeom();
    check("Onboarding: #desktop-body carries the center-shell class (ruling item 6)", onboardGeom.hasCenterShellClass);
    check("Onboarding: the wizard card is horizontally centered (ruling item 6)", Math.abs(onboardGeom.shellLeftGap - onboardGeom.shellRightGap) <= 2);
  }
  const obSkip = await page.$("#ob-skip");
  if (obSkip) { await obSkip.click(); await wait(200); }

  // Landing on #/today right after: center-shell must be OFF again (the
  // toggle, not a one-way add, is what proves this can't stick around).
  const todayAfterOnboardGeom = await readAuthGeom();
  check("Today after onboarding: center-shell class is removed again (ruling item 6 toggle, not a one-way switch)", !todayAfterOnboardGeom.hasCenterShellClass);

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
