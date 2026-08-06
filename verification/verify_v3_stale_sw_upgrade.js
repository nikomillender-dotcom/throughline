// v3 phone-auth-fix (Edelgard, 2026-07-28), prime suspect 2 from the
// emergency brief: does the v7 -> CURRENT service worker upgrade path ever
// serve a MIXED build (stale HTML with new JS, or the reverse) that could
// ALSO kill the auth submit buttons, independent of the real root cause
// (the keyboard/viewport bug fixed this same round)? "CURRENT" on purpose,
// not a pinned version number: this suite always walks OLD_BUILD_COMMIT
// forward to whatever CACHE_NAME the live repo root is on right now (v9 when
// first written, v10 through the archive-cap round, v11 as of the M6c
// build-identity fix below), so this header note never goes stale on its
// own the way the CACHE_NAME assertions further down still have to be
// updated by hand every round. Walks the upgrade
// deliberately, in ONE continuous browser session so the later stages are
// testing a REAL already-open tab, not a fresh one: (1) the OLD build
// (commit f4dabf4, service worker cache v7) loaded fresh, SW fully
// installed; (2) the server's files flip to the CURRENT build under the
// SAME origin (simulating a live deploy) with NO reload, the exact "tab
// left open through a deploy" moment; (3) one reload (the classic race
// point: this navigation can still be served by the outgoing SW before it
// finishes handing off); (4) a second reload, fully settled. Every stage
// runs the FULL real create-account -> vault save-gate -> sign out -> land
// on sign-in cycle with real touch taps, so a broken stage shows up as a
// real, specific failure, not a guess.
//
// Extracts the OLD build via `git archive`, so this suite only ever needs
// the current git history, never a hand-maintained second checkout.
//
// Run: node verification/verify_v3_stale_sw_upgrade.js
const { spawn, execSync } = require("child_process");
const os = require("os");
const path = require("path");
const puppeteer = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175"; // this suite manages its OWN spawn/kill server lifecycle, unrelated to the shared dev server on 5178
const REPO_ROOT = path.join(__dirname, "..");
const OLD_BUILD_COMMIT = "f4dabf4"; // v3 desktop-fix round: last commit still on service worker cache v7
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) { results.pass += 1; console.log("PASS:", msg); }
  else { results.fail += 1; console.error("FAIL:", msg); }
}

/** `git worktree add` instead of `git archive | tar`: a real, well-supported
 *  git mechanism for "give me commit X's tree in its own directory,"
 *  cross-platform, no shell-specific tar quoting to fight (tar's own
 *  Windows-path handling turned out to depend on WHICH tar.exe ends up on
 *  PATH, Git's own MSYS one vs Windows' bsdtar one, an environment detail
 *  not worth depending on for a repeatable suite). --detach so this never
 *  creates or touches a real branch. */
function extractOldBuild() {
  const dir = path.join(os.tmpdir(), `throughline-v7-build-${Date.now()}`);
  execSync(`git worktree add --detach "${dir}" ${OLD_BUILD_COMMIT}`, { cwd: REPO_ROOT });
  return dir;
}
function removeOldBuild(dir) {
  try { execSync(`git worktree remove --force "${dir}"`, { cwd: REPO_ROOT }); } catch { /* best effort cleanup */ }
}

function startServer(cwd) {
  return spawn(process.execPath, ["server.js"], { cwd, stdio: "ignore" });
}
function stopServer(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.killed) return resolve();
    proc.once("exit", resolve);
    proc.kill();
    setTimeout(resolve, 1500);
  });
}
async function waitForServerUp(timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(BASE + "/sw.js");
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await wait(150);
  }
  throw new Error("server did not come up in time");
}

async function rawTap(page, sel) {
  const el = await page.$(sel);
  if (!el) return false;
  const box = await el.boundingBox();
  if (!box) return false;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  return true;
}

/** Real create-account -> vault save-gate -> sign out -> lands on sign-in,
 *  entirely with real touch taps and real key events, leaving a clean
 *  signed-out state for whatever stage runs next. */
async function fullSignupCycle(page) {
  try {
    await page.waitForSelector("#signup-form", { timeout: 6000 });
    const uname = "stalesw" + Date.now() + Math.floor(Math.random() * 1000);
    await page.type("#su-username", uname, { delay: 5 });
    await page.type("#su-password", "correcthorsebatterystaple", { delay: 5 });
    if (!(await rawTap(page, "#signup-submit"))) return false;
    await page.waitForSelector(".vault", { timeout: 6000 });
    await rawTap(page, "#pin-confirm-checkbox");
    await wait(60);
    await rawTap(page, "#pin-continue-btn");
    await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 6000 });
    await page.waitForSelector("#signin-form", { timeout: 6000 });
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const oldBuildDir = extractOldBuild();
  let currentServer = null;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });
  const page = await browser.newPage();
  await page.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
  });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  try {
    // ---- Stage 1: old build, fresh, SW fully installed ----
    currentServer = startServer(oldBuildDir);
    await waitForServerUp();
    await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 8000 });
    const sw1 = await page.evaluate(async () => (await caches.keys())[0]);
    assert(sw1 === "throughline-shell-v7", `stage 1: old build's service worker cache is the expected pre-upgrade version (got "${sw1}")`);
    await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
    await rawTap(page, 'a[href="#/signup"]');
    assert(await fullSignupCycle(page), "stage 1 (old build, fully installed): real-tap signup cycle completes");

    // ---- Stage 2: server flips to the current (fixed) build, NO reload ----
    await stopServer(currentServer);
    currentServer = startServer(REPO_ROOT);
    await waitForServerUp();
    await wait(200);
    await rawTap(page, 'a[href="#/signup"]');
    assert(await fullSignupCycle(page), "stage 2 (deploy shipped underneath the open tab, NO reload yet): real-tap signup cycle completes");
    await rawTap(page, 'a[href="#/signup"]'); // back to a clean signup form for stage 3's own reload

    // ---- Stage 3: one reload (the classic race point) ----
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => location.hash === "#/signin" || location.hash === "#/today", { timeout: 8000 }).catch(() => {});
    // SELF-CAUGHT while adding the M6c build-identity check below: this
    // defensive fallback (re-navigate to #/signup if the reload did not
    // preserve it) was here before this round and must stay. In practice
    // the reload DOES preserve the #/signup hash (a signed-out session hits
    // AUTH_ROUTES directly for that route, on both builds), which is why
    // this branch rarely fires, but "rarely fires" is not "provably never
    // fires," and dropping a defensive fallback silently because a suite
    // happened to pass without it once is exactly the kind of quiet
    // regression the narrated-code rule exists to catch. Restored, not
    // removed.
    if ((await page.evaluate(() => location.hash)) !== "#/signup") {
      await page.waitForSelector('a[href="#/signup"]', { timeout: 5000 }).catch(() => {});
      await rawTap(page, 'a[href="#/signup"]');
    }
    // M6c fix (Frederick's v3 replacement gate, must-fix round): before this
    // round, nothing here ever asked WHICH BUILD actually rendered at this
    // stage, only whether the signup cycle worked, and the signup cycle
    // works identically on the old build too, so this suite could not fail
    // on the exact two-reload bug it exists to walk. The
    // interactive-widget=resizes-content viewport meta tag is the marker:
    // it shipped in the phone-auth-fix round (2026-07-28, commit fd64b74),
    // strictly AFTER OLD_BUILD_COMMIT (f4dabf4, desktop-fix round), so its
    // presence or absence in the LIVE document at this exact moment
    // identifies old vs current build with no ambiguity. Cache-first means
    // this reload is answered from whichever cache was already open when
    // this navigation's fetch event fired (sw.js's own corrected header
    // note, M6a); the CURRENT build's own registerServiceWorker() one-shot
    // reload (M6b) only exists inside code that has not loaded yet on THIS
    // exact reload, so it cannot retroactively shorten this one specific
    // old-build transition, only every deploy from this build onward. This
    // assertion records the true, current build identity at this stage
    // rather than assuming either answer, so a future regression in either
    // direction (the new build somehow NOT appearing by stage 4, or some
    // change making cache-first stop serving the outgoing shell here) shows
    // up as a real, specific failure instead of staying invisible forever.
    const stage3HasNewMeta = await page.evaluate(() => {
      const meta = document.querySelector('meta[name="viewport"]');
      return Boolean(meta && meta.content.includes("interactive-widget"));
    });
    console.log(`INFO: stage 3 (one reload after the deploy) rendered the ${stage3HasNewMeta ? "NEW" : "OLD"} build (interactive-widget meta ${stage3HasNewMeta ? "present" : "absent"}).`);
    assert(await fullSignupCycle(page), "stage 3 (one reload after the deploy): real-tap signup cycle completes");

    // ---- Stage 4: a second reload, fully settled ----
    await wait(300);
    await page.reload({ waitUntil: "networkidle0" });
    const sw4Keys = await page.evaluate(async () => await caches.keys());
    assert(sw4Keys.includes("throughline-shell-v11"), `stage 4: fully settled onto the CURRENT service worker cache version (got ${JSON.stringify(sw4Keys)})`);
    // M6c, the stage-4 half: the same build-identity check, now asserted
    // (not just logged) since by stage 4 the upgrade is expected to be
    // FULLY settled onto the current build; a false result here would be a
    // real regression, not an expected mid-upgrade state like stage 3's.
    const stage4HasNewMeta = await page.evaluate(() => {
      const meta = document.querySelector('meta[name="viewport"]');
      return Boolean(meta && meta.content.includes("interactive-widget"));
    });
    assert(stage4HasNewMeta, "stage 4: fully settled render is the CURRENT build (interactive-widget viewport meta present)");
    await page.waitForFunction(() => location.hash === "#/signin", { timeout: 8000 }).catch(() => {});
    await rawTap(page, 'a[href="#/signup"]');
    assert(await fullSignupCycle(page), "stage 4 (fully settled, matches a genuinely fresh load): real-tap signup cycle completes");

    // The actual keyboard-trap fix must hold all the way through the
    // upgrade path too, not just on a from-scratch fresh load.
    await rawTap(page, 'a[href="#/signup"]');
    await page.waitForSelector("#signup-form", { timeout: 5000 });
    const geomAtEnd = await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", { value: window.innerHeight - 420, configurable: true });
      window.visualViewport.dispatchEvent(new Event("resize"));
      const r = document.querySelector("#signup-submit").getBoundingClientRect();
      return r.bottom <= window.visualViewport.height;
    });
    assert(geomAtEnd, "after the full upgrade path, the keyboard-aware fix (--app-vvh) is still correctly wired up and working");

    assert(pageErrors.length === 0, `zero console/page errors across the whole upgrade-path run (got ${JSON.stringify(pageErrors)})`);
  } finally {
    await browser.close();
    await stopServer(currentServer);
    removeOldBuild(oldBuildDir);
  }

  console.log(`\n${results.pass} passed, ${results.fail} failed.`);
  if (results.fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error("STALE SW UPGRADE SUITE FAILED:", err);
  process.exit(1);
});
