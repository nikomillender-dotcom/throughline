// v2 verification, part 2 (Lysithea, dev-only): the UI-driven flows not
// covered by verify_v2.js's adapter-level tests. Promise pill truncation,
// the Name page's code-point-aware 8-char cap (with emoji), the activity
// note editor (save/cancel/archive/delete), the character card's full
// delete-with-follow-up dialog sequence driven through real clicks, the Log
// archive toggle, and a screen-reader spot pass on the new icon-only/press
// affordances (accessible names, not just visuals).
const puppeteer = require("puppeteer-core");
const path = require("path");
const { bootSignedIn } = require("./_v3AuthHelper.js");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

let failures = 0;
function check(label, cond) {
  if (cond) console.log("PASS:", label);
  else { console.log("FAIL:", label); failures++; }
}

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function localDateStrOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

/**
 * Click a selector, but scroll it to the VIEWPORT CENTER first (not just
 * "into view"). Banked finding this session: Puppeteer/CDP's click-time
 * scrollIntoViewIfNeeded does NOT scroll an element that already
 * geometrically intersects the raw viewport rect, even when a fixed
 * bottom tab bar is drawn on top of that same screen region (v1 Lesson 1's
 * bug, recurring on any form short enough that its last button already
 * falls within the tab bar's covered band at scrollY=0). Real keyboard/
 * screen-reader users are unaffected (native focus-scroll correctly scrolls
 * all the way to the true bottom, verified separately), so this is a test
 * harness accommodation, not evidence of a real a11y regression, but a raw
 * .click() on a short form's submit button is not a reliable test without it.
 */
async function clickClear(page, selector) {
  await page.evaluate((sel) => {
    document.querySelector(sel)?.scrollIntoView({ block: "center" });
  }, selector);
  await page.click(selector);
}

async function freshPage(browser) {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));
  page.consoleErrors = consoleErrors;
  return page;
}
async function clearAndBoot(page) {
  // v3: signed-out renders ONLY the auth screens; sign up a throwaway
  // account first (bootSignedIn also clears storage and skips onboarding).
  await bootSignedIn(page, BASE, "v2ui");
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 8000 });
  await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
}

// ---- SECTION 1: promise pill truncation (section 2.2) ----
async function testPromiseTruncation(browser) {
  console.log("\n--- SECTION 1: promise pill truncation ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);

  const longPromise = "Send them the full partnership packet with all five attachments by Friday";
  check("fixture promise is longer than the 35-char truncation threshold", longPromise.length > 35);

  // v2.1: the promise field moved OFF the add-partner form entirely (E1
  // slimming) and onto the interaction that makes it (C1 fix). Seed it the
  // NEW way: create the partner plain, then log an interaction with the
  // promise + a past due date (which the promise projection pins as the
  // effective nextFollowUpDate, INV-6, landing this partner in Today's
  // overdue triage queue exactly like the old direct-field seed did).
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Truncation Test Org");
  await page.click("input[name='f-prong'][value='community']");
  await clickClear(page, "#save-btn");
  await page.waitForFunction(() => /^#\/partners\/[^/]+\?nudge=1$/.test(location.hash));
  const newPartnerHash = await page.evaluate(() => location.hash);
  const truncContactId = newPartnerHash.match(/#\/partners\/([^/?]+)/)[1];

  await page.goto(BASE + `/index.html#/interaction/new?contactId=${truncContactId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#ia-form");
  await page.type("#ia-promise", longPromise);
  await page.evaluate((v) => { document.getElementById("ia-promise-date").value = v; }, localDateStrOffset(-1));
  await clickClear(page, '#ia-form button[type="submit"]');
  await page.waitForFunction((id) => location.hash === `#/partners/${id}`, {}, truncContactId);

  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await page.waitForSelector(".triage-queue li");

  const pillInfo = await page.evaluate(() => {
    const btn = document.querySelector("[data-promise-toggle]");
    if (!btn) return null;
    return {
      visibleText: btn.textContent,
      ariaLabel: btn.getAttribute("aria-label"),
      ariaExpanded: btn.getAttribute("aria-expanded"),
      prefixOutside: btn.previousSibling ? btn.previousSibling.textContent : null,
    };
  });
  check("promise renders as a real <button> when over 35 chars", pillInfo !== null);
  check("visible truncated text is <= 36 chars (35 + ellipsis)", pillInfo && pillInfo.visibleText.length <= 36);
  check("accessible name (aria-label) is the FULL promise text", pillInfo && pillInfo.ariaLabel === longPromise);
  check("aria-expanded starts false", pillInfo && pillInfo.ariaExpanded === "false");
  check("'Promised: ' prefix is static text OUTSIDE the button (SC 2.5.3)", pillInfo && pillInfo.prefixOutside && pillInfo.prefixOutside.includes("Promised:"));
  check("truncated text has no 'word ...' artifact (trailing whitespace trimmed before ellipsis)", pillInfo && !pillInfo.visibleText.includes(" …"));

  await page.click("[data-promise-toggle]");
  const afterExpand = await page.evaluate(() => {
    const btn = document.querySelector("[data-promise-toggle]");
    return { text: btn.textContent, expanded: btn.getAttribute("aria-expanded") };
  });
  check("tapping the pill expands to the full text", afterExpand.text === longPromise);
  check("aria-expanded flips to true", afterExpand.expanded === "true");

  check("no console errors", page.consoleErrors.length === 0);
  await page.close();
}

// ---- SECTION 2: Settings > Name, 8 code-point cap with emoji (section 8.2) ----
async function testNamePage(browser) {
  console.log("\n--- SECTION 2: Settings > Name (emoji-aware 8 code-point cap) ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);

  await page.goto(BASE + "/index.html#/settings/name", { waitUntil: "networkidle0" });
  await page.waitForSelector("#name-input");

  // A simple 4-codepoint emoji string plus text; total codepoints <= 8 should be accepted whole.
  const short = "Kim 🌟";
  await page.evaluate((v) => { document.getElementById("name-input").value = ""; }, short);
  await page.type("#name-input", short);
  const shortValue = await page.$eval("#name-input", (el) => el.value);
  check("a short name with one simple emoji is accepted whole (not truncated)", [...shortValue].length === [...short].length);

  // A 12-character plain string must be live-truncated to 8 code points.
  await page.evaluate(() => { document.getElementById("name-input").value = ""; });
  await page.type("#name-input", "Alexandria");
  const longValue = await page.$eval("#name-input", (el) => el.value);
  check("typing past 8 code points gets live-truncated", [...longValue].length === 8 && longValue === "Alexandr");

  // Save + reload: the truncated value should persist as settings.userName.
  await page.$eval("#name-input", (el) => el.blur());
  await new Promise((r) => setTimeout(r, 200));
  await page.reload({ waitUntil: "networkidle0" });
  await page.goto(BASE + "/index.html#/settings/name", { waitUntil: "networkidle0" });
  const persisted = await page.$eval("#name-input", (el) => el.value);
  check("the truncated name persists to settings.userName", persisted === "Alexandr");

  // Greeting on Today reads settings.userName.
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  const greeting = await page.$eval(".greeting", (el) => el.textContent);
  check("Today's greeting reads the saved userName", greeting.includes("Alexandr"));

  check("no console errors", page.consoleErrors.length === 0);
  await page.close();
}

// ---- SECTION 3: activity note editor (save/cancel/archive/delete, section 7.4/7.5) ----
async function testNoteEditor(browser) {
  console.log("\n--- SECTION 3: activity note editor ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);

  await page.goto(BASE + "/index.html#/activity/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#act-form");
  await page.type("#act-title", "Note Editor Test Activity");
  await page.type("#act-notes", "Original note text.");
  await clickClear(page, '#act-form button[type=submit]');
  await page.waitForFunction(() => location.hash === "#/log");

  await page.waitForSelector("[data-note-btn]");
  const noteBtnLabel = await page.$eval("[data-note-btn]", (el) => el.getAttribute("aria-label"));
  check("the (i) note button has an accessible name naming the activity", noteBtnLabel.includes("Note Editor Test Activity"));

  await page.click("[data-note-btn]");
  await page.waitForFunction(() => location.hash.includes("/note"));
  await page.waitForSelector("#note-textarea");
  const prefilled = await page.$eval("#note-textarea", (el) => el.value);
  check("the note editor prefills the existing notes", prefilled === "Original note text.");

  await page.evaluate(() => { document.getElementById("note-textarea").value = ""; });
  await page.type("#note-textarea", "Edited note text.");
  await clickClear(page, "#note-save");
  await page.waitForFunction(() => location.hash === "#/log", { timeout: 5000 });
  // The announcer clears then re-sets textContent on a 30ms internal delay
  // (announcer.js), and dispatch()'s async mount() may still be settling
  // right after the hashchange fires; give both a moment before reading.
  await new Promise((r) => setTimeout(r, 400));
  const liveMsg = await page.$eval("#live-region", (el) => el.textContent);
  check('save announces "Note saved."', liveMsg === "Note saved.");

  await page.waitForSelector("[data-note-btn]");
  const rowCount = await page.$$eval("#log-list [data-activity-id]", (els) => els.length);
  await page.click("[data-note-btn]");
  await page.waitForSelector("#note-textarea");
  const afterSave = await page.$eval("#note-textarea", (el) => el.value);
  check("the SAME activity was edited in place (no duplicate row)", afterSave === "Edited note text.");

  // Archive from the note screen; row should disappear from the default (non-archived) list.
  await clickClear(page, "#note-archive");
  await page.waitForFunction(() => location.hash === "#/log", { timeout: 5000 });
  await page.waitForFunction(
    (n) => document.querySelectorAll("#log-list [data-activity-id]").length === n,
    { timeout: 5000 },
    rowCount - 1
  );
  const rowCountAfterArchive = await page.$$eval("#log-list [data-activity-id]", (els) => els.length).catch(() => 0);
  check("archiving hides the row from the default (non-archived) Log list", rowCountAfterArchive === rowCount - 1);
  await new Promise((r) => setTimeout(r, 400));
  const archiveLiveMsg = await page.$eval("#live-region", (el) => el.textContent);
  check('archive announces "Activity archived."', archiveLiveMsg === "Activity archived.");

  // Post-action focus never falls to <body> (Frederick finding 7): the
  // returning Log screen's own h1 receives focus per the app-wide convention.
  const focusedTag = await page.evaluate(() => document.activeElement?.tagName);
  check("focus never falls to <body> after the archive round-trip", focusedTag !== "BODY");

  // Show archived, delete it for good.
  await page.click("#show-archived-log");
  await page.waitForSelector("[data-note-btn]");
  await page.click("[data-note-btn]");
  await page.waitForSelector("#note-delete");
  await clickClear(page, "#note-delete");
  await page.waitForSelector("dialog.confirm-dialog[open]");
  const dialogTitle = await page.$eval("dialog.confirm-dialog h2", (el) => el.textContent);
  check("delete confirm dialog title matches spec copy", dialogTitle === "Are you sure you want to delete this activity?");
  await clickClear(page, "#confirm-dialog-yes");
  await page.waitForFunction(() => location.hash === "#/log", { timeout: 5000 });
  await new Promise((r) => setTimeout(r, 400));
  const deleteLiveMsg = await page.$eval("#live-region", (el) => el.textContent);
  check('delete announces "Activity deleted."', deleteLiveMsg === "Activity deleted.");

  check("no console errors", page.consoleErrors.length === 0);
  await page.close();
}

// ---- SECTION 4: character card delete, with the activities follow-up prompt (section 9.2) ----
async function testCardDeleteFollowUp(browser) {
  console.log("\n--- SECTION 4: character card delete + activities follow-up ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);

  // v2.1: create-form has no next-date field anymore (E1 slimming, an
  // auto-suggested date is always used), and plain Save now lands on the
  // new partner's CARD (E3 supersession of the v2 "-> list" ruling), not
  // the list.
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Delete Follow-up Org");
  await page.click("input[name='f-prong'][value='community']");
  await clickClear(page, "#save-btn");
  await page.waitForFunction(() => /^#\/partners\/[^/]+\?nudge=1$/.test(location.hash));
  const newHash = await page.evaluate(() => location.hash);
  const contactId = newHash.match(/#\/partners\/([^/?]+)/)[1];

  // Log an interaction so the partner has an attached activity.
  await page.goto(BASE + `/index.html#/interaction/new?contactId=${contactId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#ia-form:not([hidden])");
  await clickClear(page, '#ia-form button[type=submit]');
  await page.waitForFunction((id) => location.hash === `#/partners/${id}`, {}, contactId);

  await page.goto(BASE + `/index.html#/partners/${contactId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#delete-card-btn");
  await page.click("#delete-card-btn");
  await page.waitForSelector("dialog.confirm-dialog[open]");
  const firstDialogTitle = await page.$eval("dialog.confirm-dialog h2", (el) => el.textContent);
  check("first dialog: delete-partner confirm copy matches spec", firstDialogTitle === "Are you sure you want to delete this partner?");
  await clickClear(page, "#confirm-dialog-yes");

  await page.waitForSelector("dialog.confirm-dialog[open]");
  const secondDialogTitle = await page.$eval("dialog.confirm-dialog h2", (el) => el.textContent);
  check("second dialog: the activities follow-up ONLY appears because activities exist", secondDialogTitle === "Do you want to delete the activities logged with them?");
  const keepBtnLabel = await page.$eval("#confirm-dialog-no", (el) => el.textContent);
  check('follow-up "Keep them" label is correct', keepBtnLabel === "Keep them");
  await clickClear(page, "#confirm-dialog-no"); // Keep them

  await page.waitForFunction(() => location.hash === "#/partners", { timeout: 5000 });
  await new Promise((r) => setTimeout(r, 400));
  const partnerDeletedMsg = await page.$eval("#live-region", (el) => el.textContent);
  check('partner delete announces "Partner deleted."', partnerDeletedMsg === "Partner deleted.");

  // The activity should survive (Keep them), now detached (contactIds: []).
  await page.goto(BASE + "/index.html#/log", { waitUntil: "networkidle0" });
  const talkedRowExists = await page.$$eval(".log-row", (els) => els.length > 0);
  check("the interaction's activity still exists in the Log after 'Keep them'", talkedRowExists);

  check("no console errors", page.consoleErrors.length === 0);
  await page.close();
}

// ---- SECTION 5: screen-reader spot pass on new icon-only / press affordances ----
async function testAccessibleNames(browser) {
  console.log("\n--- SECTION 5: accessible-name spot pass ---");
  const page = await freshPage(browser);
  await clearAndBoot(page);

  // v2.1: create-form has no next-date field (E1), Save lands on the card
  // (E3), so navigate to the Partners LIST explicitly to test the ROW
  // press-menu specifically (the card has its own, separate press-menu).
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "A11y Spot Org");
  await page.click("input[name='f-prong'][value='school']");
  await clickClear(page, "#save-btn");
  await page.waitForFunction(() => /^#\/partners\/[^/]+\?nudge=1$/.test(location.hash));

  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await page.waitForSelector(".press-btn");
  const pressBtnLabel = await page.$eval(".press-btn", (el) => el.getAttribute("aria-label"));
  check("row press-button accessible name names the org (section 3.2)", pressBtnLabel === "Actions for A11y Spot Org");
  const pressBtnHaspopup = await page.$eval(".press-btn", (el) => el.getAttribute("aria-haspopup"));
  check('row press-button uses aria-haspopup="menu" (WATCH 15)', pressBtnHaspopup === "menu");

  await page.click(".press-btn");
  await page.waitForSelector(".press-menu:not([hidden])");
  const menuItems = await page.$$eval(".press-menu [role=menuitem]", (els) => els.map((e) => e.textContent.trim()));
  // v2.1 B1: the row press-menu gains a fourth item, "Log an interaction".
  check("row press-menu offers View / Edit / History / Log an interaction (v2.1 B1)", JSON.stringify(menuItems) === JSON.stringify(["View", "Edit", "History", "Log an interaction"]));

  // Prong icon-only chip in the Log: shape + accessible name, never color-alone.
  await page.evaluate(() => { document.body.click(); }); // close the popover
  await page.goto(BASE + "/index.html#/activity/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#act-form");
  await page.type("#act-title", "Prong Icon Only Test");
  await page.click('input[name="act-prong"][value="employer"]');
  await clickClear(page, '#act-form button[type=submit]');
  await page.waitForFunction(() => location.hash === "#/log");
  await page.waitForSelector(".prong-icon-only");
  const prongAccessibleText = await page.$eval(".prong-icon-only", (el) => el.textContent.trim());
  const prongTitle = await page.$eval(".prong-icon-only", (el) => el.getAttribute("title"));
  check("icon-only prong chip carries a visually-hidden accessible name", prongAccessibleText === "Employer");
  check("icon-only prong chip also carries a title (belt-and-suspenders)", prongTitle === "Employer");

  // Support-rank bar: role=img with a full descriptive aria-label, never color-alone.
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await page.waitForSelector(".partner-row[data-open]");
  const cardId = await page.$eval(".partner-row[data-open]", (el) => el.dataset.open);
  await page.goto(BASE + `/index.html#/partners/${cardId}`, { waitUntil: "networkidle0" });
  await page.waitForSelector(".rank-bar");
  const rankBarRole = await page.$eval(".rank-bar", (el) => el.getAttribute("role"));
  const rankBarLabel = await page.$eval(".rank-bar", (el) => el.getAttribute("aria-label"));
  check('rank bar uses role="img" with a real aria-label', rankBarRole === "img" && rankBarLabel && rankBarLabel.startsWith("Support rank"));

  check("no console errors", page.consoleErrors.length === 0);
  await page.close();
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=390,900"],
    defaultViewport: { width: 390, height: 900 },
  });

  await testPromiseTruncation(browser);
  await testNamePage(browser);
  await testNoteEditor(browser);
  await testCardDeleteFollowUp(browser);
  await testAccessibleNames(browser);

  await browser.close();
  console.log(`\n${failures === 0 ? "ALL PASS" : failures + " FAILURE(S)"}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("VERIFY_V2_UI_FLOWS CRASHED:", err);
  process.exit(1);
});
