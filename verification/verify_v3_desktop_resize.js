// LIVE mid-session desktop-breakpoint resize verification (Edelgard,
// ADJ-3 in edelgard-v3-integration.md). Lysithea's own build report named
// this gap honestly: the matchMedia listener (watchDesktopBreakpoint,
// src/ui/dom.js, wired in app.js's boot()) that re-dispatches on a LIVE
// breakpoint crossing was implemented but only ever verified via separate
// per-viewport page BOOTS (a fresh page.goto at each width), never a real
// resize event firing mid-session on an already-running page. This script
// closes that gap for real: one page, one boot, two live viewport
// resizes, no reload in between.
//
// Checks two independent layers that both have to hold on a LIVE resize,
// not just at boot:
//   1. The pure-CSS layer (@media (min-width: 960px) toggling .tabbar/
//      .rail-nav): the browser's own CSS engine should re-evaluate this on
//      any resize with zero JS involvement. Verified via getComputedStyle,
//      the same direct-readout method Lysithea's own self-caught cascade
//      bug (build report item 1) proves is the reliable way to check this,
//      not a screenshot or a class-name assertion.
//   2. The JS-driven content layer (watchDesktopBreakpoint -> dispatch() ->
//      mountListRail): the desktop list-rail must actually APPEAR on the
//      SAME page instance after a live resize to desktop width while on
//      Partners, and disappear again on a live resize back down, with zero
//      page reload in between either transition.
//
// Prerequisites: front-end dev server running (node server.js, port 5175).
// Run:  node verification/verify_v3_desktop_resize.js

const puppeteer = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = process.env.THROUGHLINE_FRONTEND || "http://localhost:5175";

const PHONE = { width: 390, height: 900 };
const DESKTOP = { width: 1280, height: 900 };

const errors = [];
const results = [];
function check(label, ok) {
  results.push({ label, ok });
  console.log(ok ? "PASS" : "FAIL", "-", label);
  if (!ok) process.exitCode = 1;
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: [`--window-size=${PHONE.width},${PHONE.height}`],
    defaultViewport: PHONE,
  });
  const page = await browser.newPage();
  page.on("console", (msg) => { if (msg.type() === "error") errors.push("console: " + msg.text()); });
  page.on("pageerror", (err) => errors.push("pageerror: " + err.message));

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });

  // Sign up a throwaway account so #/partners is reachable.
  const resizeUser = "resizetest" + Date.now();
  const resizePass = "correcthorsebatterystaple";
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.type("#su-username", resizeUser);
  await page.type("#su-password", resizePass);
  await page.click("#signup-submit");
  await page.waitForSelector(".vault", { timeout: 5000 });
  await page.click("#pin-confirm-checkbox");
  await page.click("#pin-continue-btn");
  // Niko's UX ruling (v3 trial-fix round): continue now signs out and lands
  // on #/signin with a confirmation; sign back in for real.
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", resizeUser);
  await page.type("#si-password", resizePass);
  await page.click("#signin-submit");
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  const obSkip = await page.$("#ob-skip");
  if (obSkip) { await obSkip.click(); await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 }); }

  page.evaluate(() => { location.hash = "#/partners"; });
  await page.waitForFunction(() => location.hash === "#/partners", { timeout: 5000 });

  // ---- baseline at PHONE width (still the same page, no resize yet) ----
  let tabbarDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .tabbar")).display);
  let railDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .rail-nav")).display);
  check("baseline at 390px: tabbar visible (flex)", tabbarDisplay === "flex");
  check("baseline at 390px: rail-nav hidden (none)", railDisplay === "none");
  let listRailEmpty = await page.evaluate(() => (document.getElementById("desktop-list-rail")?.innerHTML || "").trim().length === 0);
  check("baseline at 390px: desktop list-rail empty", listRailEmpty);

  // ---- LIVE resize to DESKTOP width, no reload ----
  await page.setViewport(DESKTOP);
  // matchMedia's change event and any resize-driven layout settle async;
  // poll rather than a fixed sleep, matching this suite's own established
  // waitForFunction convention elsewhere in the file.
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector("#nav-wrap .rail-nav")).display === "flex",
    { timeout: 3000 }
  ).catch(() => {});

  tabbarDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .tabbar")).display);
  railDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .rail-nav")).display);
  check("LIVE resize to 1280px (no reload): tabbar now hidden (none)", tabbarDisplay === "none");
  check("LIVE resize to 1280px (no reload): rail-nav now visible (flex)", railDisplay === "flex");

  await page.waitForFunction(
    () => (document.getElementById("desktop-list-rail")?.innerHTML || "").trim().length > 0,
    { timeout: 3000 }
  ).catch(() => {});
  const listRailFilled = await page.evaluate(() => (document.getElementById("desktop-list-rail")?.innerHTML || "").trim().length > 0);
  check("LIVE resize to 1280px (no reload): watchDesktopBreakpoint's dispatch() populated the desktop list-rail on Partners", listRailFilled);

  // Same self-caught bug class Lysithea named (build report item 3): a bare
  // #/partners at desktop width must show the calm prompt, not a second
  // copy of the phone list markup, INCLUDING right after a live resize
  // (not just a fresh boot at that width).
  const mainListDuplicated = await page.evaluate(() => {
    const main = document.getElementById("app-main");
    return main ? main.querySelectorAll(".partner-row").length : 0;
  });
  check("LIVE resize to 1280px: main pane does not double-render the phone partner list", mainListDuplicated === 0);

  // v3 desktop-fix round (Edelgard, D1/D3): STRENGTHENED per that round's
  // own gate instruction. The checks above only ever asserted .rail-nav's
  // `display` MODE (flex vs none), which is exactly the class of assertion
  // that stayed green on the broken layout too: .rail-nav genuinely WAS
  // display:flex at desktop width before that fix, it just collapsed to
  // its own content height instead of filling the shell, because
  // #nav-wrap (its parent) was never a flex container. A display-mode
  // check alone can never catch that class of bug again; a real geometry
  // readout can. D1/D3 are unaffected by this round's changes and are
  // still checked here on the live-resize path, not just a fresh boot.
  //
  // v3 DESKTOP-STRETCH round (Edelgard, 2026-07-24): the OLD third check
  // here asserted .app-shell was horizontally BALANCED (left gap equals
  // right gap), which was correct for the old "calm centered spine" design
  // but is now, on purpose, exactly the WRONG shape: Niko's ruling replaces
  // that centered spine with a wide, fluid, LEFT-ANCHORED shell (a fixed
  // 48px gutter past the rail/list-rail, capped at 1700px, no more auto
  // margin soaking up the right side). Re-pointed to the new geometry
  // (ruling items 1 and 2), and a NEW check added for the contextual
  // button's rail-bottom anchor (ruling item 5), since a live mid-session
  // resize is exactly the kind of path that could silently skip a CSS rule
  // a fresh-boot-only test would never catch.
  const SHELL_MAX_WIDTH = 1700;
  const SHELL_LEFT_GUTTER = 48;
  const shellGeometryAtDesktop = await page.evaluate(() => {
    const rail = document.querySelector(".rail-nav");
    const shell = document.querySelector(".app-shell");
    const headerWrap = document.getElementById("app-header-wrap");
    const listRail = document.getElementById("desktop-list-rail");
    const contextualBtn = document.getElementById("rail-contextual-btn");
    const accountChip = document.querySelector(".rail-nav__account");
    const railRect = rail.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();
    const listRailRect = listRail ? listRail.getBoundingClientRect() : null;
    // On Partners (where this check runs) the desktop list-rail is a real,
    // non-empty sibling BETWEEN the nav rail and .app-shell; the shell's
    // left edge is measured from whichever of those two actually sits
    // immediately left of .app-shell, same convention as
    // verify_v3_desktop_shell.js's readShellGeometry.
    const leftEdge = listRailRect && listRailRect.width > 0 ? listRailRect.right : railRect.right;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      railHeight: railRect.height,
      railTop: railRect.top,
      railBottom: railRect.bottom,
      headerWrapDisplay: getComputedStyle(headerWrap).display,
      shellLeft: shellRect.left,
      shellWidth: shellRect.width,
      leftEdge,
      contextualBottom: contextualBtn ? contextualBtn.getBoundingClientRect().bottom : null,
      accountTop: accountChip ? accountChip.getBoundingClientRect().top : null,
    };
  });
  check(
    "LIVE resize to 1280px: rail-nav fills the FULL viewport height, not just its own content (D1)",
    Math.abs(shellGeometryAtDesktop.railHeight - shellGeometryAtDesktop.innerHeight) <= 2
  );
  check(
    "LIVE resize to 1280px: the shipped phone header (#app-header-wrap) is hidden, only the rail wordmark shows (D3)",
    shellGeometryAtDesktop.headerWrapDisplay === "none"
  );
  check(
    "LIVE resize to 1280px: shell's left edge sits at rail width + ~48px, left-anchored not centered (ruling item 2)",
    Math.abs((shellGeometryAtDesktop.shellLeft - shellGeometryAtDesktop.leftEdge) - SHELL_LEFT_GUTTER) <= 2
  );
  {
    const available = shellGeometryAtDesktop.innerWidth - shellGeometryAtDesktop.leftEdge - SHELL_LEFT_GUTTER;
    const expectedWidth = Math.min(available, SHELL_MAX_WIDTH);
    check(
      "LIVE resize to 1280px: shell width matches the new wide/fluid cap (ruling item 1)",
      Math.abs(shellGeometryAtDesktop.shellWidth - expectedWidth) <= 3
    );
  }
  check(
    "LIVE resize to 1280px: the contextual button is anchored right above the account chip at the rail's bottom (ruling item 5)",
    shellGeometryAtDesktop.contextualBottom !== null &&
      shellGeometryAtDesktop.accountTop !== null &&
      Math.abs(shellGeometryAtDesktop.accountTop - shellGeometryAtDesktop.contextualBottom) <= 30
  );

  // ---- LIVE resize BACK to PHONE width, no reload ----
  await page.setViewport(PHONE);
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector("#nav-wrap .tabbar")).display === "flex",
    { timeout: 3000 }
  ).catch(() => {});

  tabbarDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .tabbar")).display);
  railDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#nav-wrap .rail-nav")).display);
  check("LIVE resize back to 390px (no reload): tabbar visible again (flex)", tabbarDisplay === "flex");
  check("LIVE resize back to 390px (no reload): rail-nav hidden again (none)", railDisplay === "none");

  // The D3 fix is scoped to the desktop media query; resizing back down
  // must restore the shipped phone header exactly as before (zero phone
  // regression from a fix that only ever touches @media (min-width: 960px)).
  const headerWrapDisplayAtPhone = await page.evaluate(
    () => getComputedStyle(document.getElementById("app-header-wrap")).display
  );
  check(
    "LIVE resize back to 390px: the phone header is visible again (D3 fix is desktop-only, no phone regression)",
    headerWrapDisplayAtPhone !== "none"
  );

  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed. Page errors: ${errors.length}`);
  if (errors.length) { console.log("Errors:", errors); process.exitCode = 1; }

  await browser.close();
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
