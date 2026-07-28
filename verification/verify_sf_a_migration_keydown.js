// SF-A REGRESSION (Frederick's v3 checkpoint, consolidated fix round,
// Edelgard): proves migrationReview.js's keydown listener is attached
// EXACTLY ONCE per visit to the tinder review, never once per card, and
// that N sequential ArrowRight presses across N duplicate cards fire
// EXACTLY N button-clicks, never more.
//
// This is a REPRODUCTION, the same discipline Frederick's own checkpoint
// used ("I did not assert this, I reproduced it"), not an assertion read
// off the source. Two independent DOM-level probes, neither touching any
// app internals (no decide()/mergeDuplicateContact hook needed):
//   1. Counts every `addEventListener("keydown", ...)` call made on the
//      #app-main element (a direct measurement of the accumulation bug's
//      OWN mechanism: the pre-fix code called this once per renderCard()).
//   2. Counts every `.click()` call synthesized on a button whose id is
//      #migration-yes or #migration-no (the OBSERVABLE symptom: on the
//      pre-fix code, a stale listener from an earlier card's renderCard()
//      call still fires `.click()` on that card's own now-detached button
//      the instant ANY later ArrowRight/ArrowLeft is pressed, because
//      addEventListener accumulates rather than replaces).
//
// PROVEN TO FAIL ON THE PRE-FIX CODE: run this same file with
// `git stash` applied to src/ui/views/migrationReview.js (reverting SF-A's
// fix only) and both probes fail; see edelgard-v3-fixes.md for the
// transcript. `git stash pop` (or `git checkout -- <file>`) restores the
// fix before landing.
//
// Run: node verification/verify_sf_a_migration_keydown.js
// (requires the dev server at http://localhost:5175, same as every other
// verify_v3_*.js file in this directory.)
const puppeteer = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

const results = { pass: 0, fail: 0 };
function assert(cond, msg) {
  if (cond) { results.pass += 1; console.log("PASS:", msg); }
  else { results.fail += 1; console.error("FAIL:", msg); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickClear(page, selector) {
  await page.evaluate((sel) => { document.querySelector(sel)?.scrollIntoView({ block: "center" }); }, selector);
  await page.evaluate((sel) => { document.querySelector(sel)?.click(); }, selector);
}

async function addPartner(page, org, name) {
  await page.goto(`${BASE}/index.html#/partners/new`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", org);
  await page.type("#f-contact-name", name);
  await page.click('input[name="f-prong"][value="community"]'); // required field
  await clickClear(page, "#save-btn");
  await wait(300);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // Instrumentation FIRST, before any navigation, via evaluateOnNewDocument
  // (persists across every reload in this run, which is exactly what is
  // wanted here: pure counting, no state to accidentally wipe, unlike the
  // localStorage.clear() gotcha this codebase's own brain notes warn about).
  await page.evaluateOnNewDocument(() => {
    // NET count (add increments, remove decrements), not a raw cumulative
    // add-call tally: this test's own flow visits #/migration-review TWICE
    // across two sign-in cycles (once to establish the reference baseline
    // via the "nothing to review, skip" path, once for the real duplicate
    // cards), and #app-main is never destroyed/recreated between them (only
    // its innerHTML is swapped by the router), so a raw add-tally would
    // read "2" simply because two SEPARATE, correctly-cleaned-up mount()
    // calls each added their own listener once, which is not the bug this
    // probe exists to catch. Net count is the actually-attached-right-now
    // invariant SF-A cares about: it must read 1 during a single review
    // session's cards, and it must return to 0 after navigating away
    // (proving the unmount half of the fix), regardless of how many
    // separate mount() calls happen over the WHOLE test run.
    window.__keydownListenerNet = 0;
    window.__migrationClickLog = [];
    const origAdd = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, opts) {
      if (type === "keydown" && this && this.id === "app-main") {
        window.__keydownListenerNet += 1;
      }
      return origAdd.call(this, type, listener, opts);
    };
    const origRemove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.removeEventListener = function (type, listener, opts) {
      if (type === "keydown" && this && this.id === "app-main") {
        window.__keydownListenerNet -= 1;
      }
      return origRemove.call(this, type, listener, opts);
    };
    const origClick = HTMLElement.prototype.click;
    HTMLElement.prototype.click = function () {
      if (this.id === "migration-yes" || this.id === "migration-no") {
        window.__migrationClickLog.push({ id: this.id, connected: this.isConnected });
      }
      return origClick.call(this);
    };
  });

  await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await wait(200);

  const uname = "sfatest" + Date.now();
  const pw = "correcthorsebatterystaple";

  // 1. Sign up, skip PIN confirm + onboarding.
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.type("#su-username", uname);
  await page.type("#su-password", pw);
  await clickClear(page, "#signup-submit");
  await page.waitForSelector(".pindisp");
  await page.click("#pin-confirm-checkbox");
  await clickClear(page, "#pin-continue-btn");
  // Niko's UX ruling (v3 trial-fix round): continue now signs out and lands
  // on #/signin with a confirmation; sign back in for real before this
  // suite's own logic (which needs a live, authenticated session) continues.
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  await page.waitForSelector("#signin-form");
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", uname);
  await page.type("#si-password", pw);
  await clickClear(page, "#signin-submit");
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  await wait(300);
  const obSkip = await page.$("#ob-skip");
  if (obSkip) { await obSkip.click(); await wait(300); }

  // ctx.completeSignup() (app.js) already seeded an EMPTY reference
  // snapshot the instant sign-up's vault beat finished, before this test
  // has created anything, so the partners below are NOT part of that first
  // baseline; they will show as "added" ("New here") on the very next
  // sign-in, not as duplicate candidates yet.
  await addPartner(page, "Keydown Test Org One", "Alex First");
  await addPartner(page, "Keydown Test Org Two", "Bailey Second");

  // 2. Sign out, sign back in ONCE: with 2 brand-new "added" contacts and 0
  //    duplicates, this lands on #/migration-review's SUMMARY with the
  //    "Nothing to review, continue" skip path (matches verify_v3_flows.js's
  //    own documented shape for this exact situation). Clicking through
  //    refreshes the reference snapshot to include these two, which is the
  //    REAL baseline the duplicate cards below need to exist at all.
  await page.goto(`${BASE}/index.html#/settings/account`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#sign-out-btn");
  await clickClear(page, "#sign-out-btn");
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", uname);
  await page.type("#si-password", pw);
  await clickClear(page, "#signin-submit");
  await page.waitForFunction(() => location.hash === "#/today" || location.hash === "#/migration-review", { timeout: 5000 });
  if ((await page.evaluate(() => location.hash)) === "#/migration-review") {
    await page.waitForSelector("#review-start, #review-skip");
    const skipBtn = await page.$("#review-skip");
    if (skipBtn) {
      await clickClear(page, "#review-skip");
      await page.waitForSelector("#migration-continue");
      await clickClear(page, "#migration-continue");
    }
  }
  await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });

  // 4. Add TWO more partners with the SAME org names, different ids,
  //    simulating "device B independently added these too": each becomes a
  //    possibleDuplicates CANDIDATE against the just-seeded reference.
  await addPartner(page, "Keydown Test Org One", "Alex First (device B copy)");
  await addPartner(page, "Keydown Test Org Two", "Bailey Second (device B copy)");

  // 5. Sign out, sign back in a SECOND time: this is the diff-against-
  //    reference sign-in, which must land on #/migration-review with
  //    EXACTLY 2 possible-duplicate cards to review.
  await page.goto(`${BASE}/index.html#/settings/account`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#sign-out-btn");
  await clickClear(page, "#sign-out-btn");
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  await page.evaluate(() => { document.getElementById("si-username").value = ""; }); // v3 phone-auth-fix: clear a possible prefill first, page.type() appends, it never replaces
  await page.type("#si-username", uname);
  await page.type("#si-password", pw);
  await clickClear(page, "#signin-submit");
  await page.waitForFunction(() => location.hash === "#/migration-review", { timeout: 5000 });
  await page.waitForSelector("#review-start");
  await clickClear(page, "#review-start");
  await page.waitForSelector(".migration-card__question", { timeout: 5000 });

  const firstCardCount = await page.$eval(".migration-card__count", (el) => el.textContent);
  assert(firstCardCount.includes("1 of 2"), `card 1 of 2 duplicate candidates present (got "${firstCardCount}")`);

  // Exactly ONE keydown listener must exist on #app-main after the FIRST
  // card render, the SF-A fix's own claim (attached once at mount, not
  // once per card).
  let listenerCount = await page.evaluate(() => window.__keydownListenerNet);
  assert(listenerCount === 1, `exactly 1 keydown listener on #app-main after card 1 renders (got ${listenerCount})`);

  // 6. Card 1: ArrowRight (Yes). Exactly ONE button click should log.
  await page.focus("#migration-yes");
  await page.keyboard.press("ArrowRight");
  await wait(400);
  let clickLog = await page.evaluate(() => window.__migrationClickLog);
  assert(clickLog.length === 1, `1 ArrowRight press on card 1 fires exactly 1 button click (got ${clickLog.length}: ${JSON.stringify(clickLog)})`);

  // Card 2 is now showing; still exactly 1 keydown listener (not 2).
  listenerCount = await page.evaluate(() => window.__keydownListenerNet);
  assert(listenerCount === 1, `still exactly 1 keydown listener on #app-main after card 2 renders (got ${listenerCount})`);
  const secondCardCount = await page.$eval(".migration-card__count", (el) => el.textContent).catch(() => "(no card 2 - see below)");
  console.log("Card 2 ordinal text:", secondCardCount);

  // 7. Card 2: ArrowRight (Yes). THIS is the press that reproduced the bug
  //    on the pre-fix code (Frederick's own repro: the 2nd/3rd press is
  //    where stale listeners from earlier cards co-fire). Cumulative click
  //    log must now read exactly 2, never 3+.
  await page.focus("#migration-yes");
  await page.keyboard.press("ArrowRight");
  await wait(400);
  clickLog = await page.evaluate(() => window.__migrationClickLog);
  assert(clickLog.length === 2, `2 ArrowRight presses across 2 cards fire exactly 2 button clicks total (got ${clickLog.length}: ${JSON.stringify(clickLog)})`);
  assert(clickLog.every((c) => c.connected === true), `every synthesized click landed on a live, currently-attached button, never a stale detached one (got ${JSON.stringify(clickLog)})`);

  // 8. Review must have completed cleanly: the "all set" screen, no
  //    leftover cards, and the keydown listener removed on navigating away
  //    (SF-A's unmount half, the router's currentUnmount() hook calling the
  //    function migrationReview.js's mount() now returns).
  await page.waitForSelector("#migration-continue", { timeout: 5000 });
  await clickClear(page, "#migration-continue");
  await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
  await wait(200);
  const netAfterLeaving = await page.evaluate(() => window.__keydownListenerNet);
  assert(netAfterLeaving === 0, `keydown listener net count returns to 0 after navigating away from #/migration-review (got ${netAfterLeaving})`);

  const afterState = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("throughline:v1:store"));
    return {
      activeCount: raw.contacts.filter((c) => c.status === "active").length,
      archivedCount: raw.contacts.filter((c) => c.status === "archived").length,
    };
  });
  console.log("Final contact counts:", afterState);
  // 4 partners were created total (2 pre-baseline, 2 post-baseline
  // duplicates), 2 merges happened (Yes on both cards): exactly 2 should
  // remain active, exactly 2 archived (the discarded side of each merge).
  // On the PRE-FIX code this drifts (extra/duplicate merge calls change
  // these counts), so this is a second, independent confirmation beyond
  // the click-count probes above.
  assert(afterState.activeCount === 2, `exactly 2 active contacts remain after both merges (got ${afterState.activeCount})`);
  assert(afterState.archivedCount === 2, `exactly 2 archived (discarded-side-of-merge) contacts exist (got ${afterState.archivedCount})`);

  console.log("\n=== RESULTS ===", results, "pageErrors:", pageErrors.length);
  if (pageErrors.length) console.log(JSON.stringify(pageErrors, null, 2));
  await browser.close();
  if (results.fail > 0 || pageErrors.length > 0) process.exit(1);
})();
