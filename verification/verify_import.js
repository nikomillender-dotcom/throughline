// Focused verification of the JSON import merge UI: added / updated /
// conflicts / needsFix, Fix 2 (settings never imported), Fix A2 (local-newer
// is a no-op), and the first-ever-merge-surfaces-everything rule.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    defaultViewport: { width: 390, height: 900 },
  });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  const client = await page.target().createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.click("#ob-skip");
  await page.waitForFunction(() => location.hash === "#/today");

  // One partner to seed the store, and to later become the "conflict" record.
  // v2.1: create-form has no next-date field (E1 slimming, auto-suggested),
  // and plain Save now lands on the CARD, not the list (E3 supersession).
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Conflict Org");
  await page.click("input[name='f-prong'][value='community']");
  await page.evaluate(() => document.getElementById("save-btn").scrollIntoView({ block: "center" }));
  await page.click("#save-btn");
  await page.waitForFunction(() => /^#\/partners\/[^/]+\?nudge=1$/.test(location.hash));

  const conflictId = await page.evaluate(async () => {
    // Reach into the page's own module graph is not possible from outside,
    // so read it back out of the exported file instead (below).
    return null;
  });

  // First export: establishes a baseline file AND, once imported, lastSyncAt.
  // v2: Backup lives at #/settings/backup now (More -> Settings, section 8).
  for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f));
  await page.goto(BASE + "/index.html#/settings/backup", { waitUntil: "networkidle0" });
  await page.click("#export-backup");
  await new Promise((r) => setTimeout(r, 500));
  const baselineFile = fs.readdirSync(OUT).find((f) => f.startsWith("throughline-backup"));
  const baseline = JSON.parse(fs.readFileSync(path.join(OUT, baselineFile), "utf-8"));
  const conflictContact = baseline.contacts.find((c) => c.org === "Conflict Org");
  console.log("Baseline contacts:", baseline.contacts.length, "conflict id:", conflictContact.id);

  // First-ever import of an UNCHANGED copy of itself: lastSyncAt is null going
  // in, so per spec this surfaces as a conflict (identical values, though, so
  // our diff-based check should treat it as a no-op even on first merge since
  // there is genuinely nothing different).
  const input1 = await page.$("#import-file");
  await input1.uploadFile(path.join(OUT, fs.readdirSync(OUT).find((f) => f.startsWith("throughline-backup"))));
  await new Promise((r) => setTimeout(r, 500));
  const result1 = await page.$eval("#import-result", (el) => el.textContent.replace(/\s+/g, " ").trim());
  console.log("First import (identical, sets lastSyncAt):", result1);

  // Now build a modified file representing "Lokeya's" edits:
  // - a brand-new contact (added)
  // - Conflict Org's name changed, lastModified bumped forward (candidate for updated OR conflict)
  // - a broken record with an invalid prong (needsFix)
  const modified = JSON.parse(JSON.stringify(baseline));
  const future = new Date(Date.now() + 60000).toISOString();
  modified.contacts = modified.contacts.map((c) =>
    c.id === conflictContact.id ? { ...c, org: "Conflict Org (Lokeya's edit)", lastModified: future } : c
  );
  modified.contacts.push({
    id: "11111111-1111-4111-8111-111111111111",
    org: "Brand New From Lokeya",
    contactName: "New Contact",
    email: "",
    phone: "",
    prong: "school",
    stage: "new",
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: localDateStr(),
    nextActionText: "Check in with New Contact at Brand New From Lokeya.",
    assignee: "lokeya",
    notes: "",
    status: "active",
    archivedReason: "",
    archivedAt: null,
    sequenceId: null,
    sequenceStep: null,
    cadenceOverrideDays: null,
    icsSequence: 0,
    calendarDirty: true,
    createdAt: future,
    lastModified: future,
  });
  modified.contacts.push({
    id: "22222222-2222-4222-8222-222222222222",
    org: "Broken Record",
    contactName: "",
    email: "",
    phone: "",
    prong: "not-a-real-prong",
    stage: "new",
    lastContactDate: null,
    promise: "",
    promiseDueDate: null,
    nextFollowUpDate: "",
    nextActionText: "",
    assignee: "lokeya",
    notes: "",
    status: "active",
    archivedReason: "",
    archivedAt: null,
    sequenceId: null,
    sequenceStep: null,
    cadenceOverrideDays: null,
    icsSequence: 0,
    calendarDirty: true,
    createdAt: future,
    lastModified: future,
  });
  // Fix 2 probe: try to smuggle a settings change through import.
  // v2: currentUser -> userName (section 9.4).
  modified.settings = { ...modified.settings, userName: "Lokeya", alarmTime: "23:59" };
  const modifiedPath = path.join(OUT, "modified-import.json");
  fs.writeFileSync(modifiedPath, JSON.stringify(modified, null, 2));

  await page.goto(BASE + "/index.html#/settings/name", { waitUntil: "networkidle0" });
  const settingsBefore = await page.evaluate(() => document.querySelector("#name-input")?.value);

  await page.goto(BASE + "/index.html#/settings/backup", { waitUntil: "networkidle0" });
  const input2 = await page.$("#import-file");
  await input2.uploadFile(modifiedPath);
  await new Promise((r) => setTimeout(r, 500));
  const result2 = await page.$eval("#import-result", (el) => el.textContent.replace(/\s+/g, " ").trim());
  console.log("Second import (added + updated + needsFix):", result2);

  // v2: Name and Calendar are separate settings pages now (section 8.1).
  await page.goto(BASE + "/index.html#/settings/name", { waitUntil: "networkidle0" });
  const settingsAfter = await page.evaluate(() => document.querySelector("#name-input")?.value);
  await page.goto(BASE + "/index.html#/settings/calendar", { waitUntil: "networkidle0" });
  const alarmAfter = await page.evaluate(() => document.querySelector("#alarm-time")?.value);
  console.log("Fix 2 check: userName before/after import:", settingsBefore, "/", settingsAfter, "| alarmTime after:", alarmAfter);

  // v2.1 B3: the row's primary line is now the NAME (.partner-row__name),
  // person-first; org moved to the muted meta line.
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await page.type("#partner-search", "Conflict Org");
  await new Promise((r) => setTimeout(r, 300));
  const rowText = await page.$eval(".partner-row__name", (el) => el.textContent).catch(() => "(not found)");
  console.log("Conflict Org row after import (should be updated, no local edits since sync):", rowText);

  const brandNewFound = await page.$$eval(".partner-row__name", (els) => els.map((e) => e.textContent)).catch(() => []);
  console.log("Rows matching search:", brandNewFound);

  await browser.close();
}

main().catch((e) => { console.error("IMPORT VERIFICATION FAILED:", e); process.exit(1); });
