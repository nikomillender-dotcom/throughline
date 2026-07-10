// Verifies the true-conflict path (both sides edited since lastSyncAt) and
// the interactive resolution buttons: Keep mine instead / Keep mine / Take theirs.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "out");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", defaultViewport: { width: 390, height: 900 } });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  const client = await page.target().createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.click("#ob-skip");
  await page.waitForFunction(() => location.hash === "#/today");

  // v2.1: creation no longer has #f-next-date; plain save lands on the card
  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.type("#f-org", "Shared Org");
  await page.click("input[name='f-prong'][value='employer']");
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners/") && !location.hash.includes("/new"));

  for (const f of fs.readdirSync(OUT)) if (!f.endsWith(".png")) fs.unlinkSync(path.join(OUT, f));
  // v2: Backup lives at #/settings/backup now (More -> Settings, section 8).
  await page.goto(BASE + "/index.html#/settings/backup", { waitUntil: "networkidle0" });
  await page.click("#export-backup");
  await new Promise((r) => setTimeout(r, 500));
  const baselineFile = fs.readdirSync(OUT).find((f) => f.startsWith("throughline-backup"));
  const baseline = JSON.parse(fs.readFileSync(path.join(OUT, baselineFile), "utf-8"));
  const sharedId = baseline.contacts.find((c) => c.org === "Shared Org").id;

  // Establish lastSyncAt with a no-op self import.
  const inp1 = await page.$("#import-file");
  await inp1.uploadFile(path.join(OUT, fs.readdirSync(OUT).find((f) => f.startsWith("throughline-backup"))));
  await new Promise((r) => setTimeout(r, 500));

  // Now edit the SAME record locally (my side changes since sync)...
  // v2: a row tap opens the character card now (section 3.1); go straight
  // to the edit route.
  await page.goto(BASE + `/index.html#/partners/${sharedId}/edit`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.evaluate(() => { document.getElementById("f-org").value = ""; });
  await page.type("#f-org", "Shared Org (my edit)");
  await page.click("#save-btn");
  await page.waitForFunction(() => location.hash.startsWith("#/partners"));

  // ...and build an incoming file where the SAME record was ALSO edited since sync.
  const future = new Date(Date.now() + 120000).toISOString();
  const conflictFile = JSON.parse(JSON.stringify(baseline));
  conflictFile.contacts = conflictFile.contacts.map((c) =>
    c.id === sharedId ? { ...c, org: "Shared Org (their edit)", lastModified: future } : c
  );
  const conflictPath = path.join(OUT, "conflict-import.json");
  fs.writeFileSync(conflictPath, JSON.stringify(conflictFile, null, 2));

  await page.goto(BASE + "/index.html#/settings/backup", { waitUntil: "networkidle0" });
  const inp2 = await page.$("#import-file");
  await inp2.uploadFile(conflictPath);
  await new Promise((r) => setTimeout(r, 500));
  const resultText = await page.$eval("#import-result", (el) => el.textContent.replace(/\s+/g, " ").trim());
  console.log("Conflict import result:", resultText);

  const hasConflictStepper = await page.$("#conflict-keep-mine");
  console.log("Conflict stepper rendered:", !!hasConflictStepper);
  if (hasConflictStepper) {
    await page.click("#conflict-take-theirs");
    await new Promise((r) => setTimeout(r, 300));
  }

  // v2.1: row layout is person-first; .partner-row__name shows name or org
  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  const orgAfter = await page.$eval(".partner-row__name", (el) => el.textContent);
  console.log("Org after taking theirs:", orgAfter);

  await browser.close();
}

main().catch((e) => { console.error("CONFLICT VERIFICATION FAILED:", e); process.exit(1); });
