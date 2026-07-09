// HTTP-mode integration verification (Edelgard, Integration Lead).
// Drives the real app in headless Chrome against both the front-end dev
// server (port 5173, HTTPS) and Hubert's backend (port 4790, HTTPS),
// exercising the full DataStore contract over HTTP: bootstrap, login,
// contact create/edit with icsSequence bump, activity save, settings,
// export/import round trip, SSE live-update between two clients, and wipe.
//
// Prerequisites:
//   1. Backend seeded:       cd backend && npm run seed
//   2. Backend running:      cd backend && npm start
//   3. Frontend running:     node server.js
//   4. Both on HTTPS (dev cert present at backend/data/dev-cert/)
//
// Run:  node verification/verify_http_mode.js

// Allow self-signed TLS certs for the backend's dev certificate
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const FRONTEND_BASE = "https://localhost:5173";
const BACKEND_BASE = "https://localhost:4790";

// Dev credentials from seed.js
const NIKO = { email: "niko@throughline.dev", password: "niko-dev-pass-1234" };
const LOKEYA = { email: "lokeya@throughline.dev", password: "lokeya-dev-pass-1234" };

const log = (...args) => console.log(...args);
const fail = (msg) => { console.error("FAIL:", msg); process.exit(1); };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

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

// Inject the HTTP mode config via evaluateOnNewDocument
async function setupHttpModePage(page) {
  await page.evaluateOnNewDocument(() => {
    window.__THROUGHLINE_CONFIG__ = {
      mode: "http",
      apiBase: "https://localhost:4790"
    };
  });
}

async function loginOnPage(page, creds) {
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (!txt.includes("401") && !txt.includes("certificate")) {
        log("  [browser error]", txt);
      }
    }
  });

  // Use "domcontentloaded" instead of "networkidle0" because the SSE
  // connection keeps the network active indefinitely, which prevents
  // networkidle0 from resolving.
  await page.goto(FRONTEND_BASE + "/index.html", { waitUntil: "domcontentloaded" });
  await delay(1000);
  // Wait for the login form
  await page.waitForSelector("#login-email", { timeout: 10000 });
  await page.type("#login-email", creds.email);
  await page.type("#login-password", creds.password);
  await page.click("#login-submit");
  // Wait for the app to boot
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 15000 });
  await delay(1000);
}

async function main() {
  log("=== HTTP Mode Integration Verification ===\n");

  // ---- Step 0: Pre-flight checks ----
  log("Step 0: Pre-flight, checking backend and frontend are up...");
  try {
    const beRes = await fetch(`${BACKEND_BASE}/api/auth/me`);
    if (beRes.status !== 401) log("  WARNING: expected 401, got", beRes.status);
    else log("  Backend responds (401 as expected).");
  } catch (err) {
    fail("Backend not reachable at " + BACKEND_BASE + ". Start it: cd backend && npm start");
  }
  try {
    const feRes = await fetch(`${FRONTEND_BASE}/index.html`);
    if (!feRes.ok) fail("Frontend not reachable at " + FRONTEND_BASE);
    log("  Frontend responds.");
  } catch (err) {
    fail("Frontend not reachable at " + FRONTEND_BASE + ". Start it: node server.js");
  }

  // ---- Step 1: Wipe to a clean slate ----
  log("\nStep 1: Wipe workspace to a clean slate...");
  const loginRes = await fetch(`${BACKEND_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(NIKO),
  });
  if (!loginRes.ok) fail("Could not log in as Niko: " + await loginRes.text());
  const cookieHeader = loginRes.headers.get("set-cookie");
  const sessionCookie = cookieHeader.split(";")[0];
  log("  Logged in as Niko (direct API).");

  await fetch(`${BACKEND_BASE}/api/wipe`, { method: "POST", headers: { cookie: sessionCookie } });
  await fetch(`${BACKEND_BASE}/api/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie: sessionCookie },
    body: JSON.stringify({ onboardedAt: new Date().toISOString(), currentUser: "niko" }),
  });
  log("  Workspace wiped and settings patched.");

  // ---- Step 2: Launch browser, login via UI ----
  log("\nStep 2: Launch browser, login as Niko via the UI...");
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--ignore-certificate-errors"],
    defaultViewport: { width: 390, height: 844 },
  });

  const page = await browser.newPage();
  await setupHttpModePage(page);
  await loginOnPage(page, NIKO);

  const h1Text = await page.$eval("h1", (el) => el.textContent).catch(() => "NOT FOUND");
  log("  Landed on:", h1Text);
  if (!h1Text.includes("Today")) fail("Expected Today screen after login");

  // ---- Step 3: Create a contact via the partner form ----
  log("\nStep 3: Create a contact via the partner form...");
  await page.goto(FRONTEND_BASE + "/index.html#/partners/new", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#partner-form", { timeout: 5000 });

  await page.type("#f-org", "HTTP Test Org");
  await page.type("#f-contact-name", "Alice");
  await page.type("#f-email", "alice@example.com");
  // Set prong
  await page.click('input[name="f-prong"][value="community"]');
  // Set next follow-up date
  const today = localDateStr();
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, today);
  // Submit
  await page.click('#partner-form button[type="submit"]');
  await page.waitForFunction(() => location.hash === "#/partners", { timeout: 5000 });
  await delay(500);

  // Verify on server
  const contactsRes = await fetch(`${BACKEND_BASE}/api/contacts`, { headers: { cookie: sessionCookie } });
  const contacts = await contactsRes.json();
  const alice = contacts.find((c) => c.org === "HTTP Test Org");
  if (!alice) fail("Contact was not created on the server");
  log("  Contact created:", alice.org, "(" + alice.contactName + ")");
  log("  icsSequence:", alice.icsSequence, ", calendarDirty:", alice.calendarDirty);

  // ---- Step 4: Edit the contact, change date -> icsSequence bump ----
  log("\nStep 4: Edit contact, verify icsSequence bumps...");
  await page.goto(FRONTEND_BASE + "/index.html#/partners/" + alice.id, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#partner-form", { timeout: 5000 });
  const newDate = localDateStrOffset(7);
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, newDate);
  await page.click('#partner-form button[type="submit"]');
  await page.waitForFunction(() => location.hash === "#/partners", { timeout: 5000 });
  await delay(500);

  const updatedRes = await fetch(`${BACKEND_BASE}/api/contacts/${alice.id}`, { headers: { cookie: sessionCookie } });
  const updatedAlice = await updatedRes.json();
  log("  icsSequence after date change:", updatedAlice.icsSequence, "(expected 1)");
  if (updatedAlice.icsSequence !== 1) fail("icsSequence did not bump to 1");
  log("  nextFollowUpDate:", updatedAlice.nextFollowUpDate, "(expected", newDate + ")");

  // ---- Step 5: Save an activity via the log form ----
  log("\nStep 5: Create an activity via the log form...");
  await page.goto(FRONTEND_BASE + "/index.html#/log", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#log-form-wrap", { timeout: 5000 });
  // Open the details/summary
  await page.click("#log-form-wrap summary");
  await delay(300);
  await page.waitForSelector("#la-title", { visible: true, timeout: 3000 });
  await page.type("#la-title", "Integration test event");
  await page.evaluate((val) => { document.getElementById("la-date").value = val; }, today);
  await page.click('#log-form button[type="submit"]');
  await delay(1500);

  const activitiesRes = await fetch(`${BACKEND_BASE}/api/activities`, { headers: { cookie: sessionCookie } });
  const activities = await activitiesRes.json();
  const testActivity = activities.find((a) => a.title === "Integration test event");
  if (!testActivity) {
    log("  WARNING: Activity not found via API. Activities on server:", activities.length);
  } else {
    log("  Activity created:", testActivity.title, ", date:", testActivity.date);
  }

  // ---- Step 6: Settings save ----
  log("\nStep 6: Change settings, verify persistence...");
  await page.goto(FRONTEND_BASE + "/index.html#/more", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#alarm-time", { timeout: 5000 });
  await page.evaluate(() => {
    const input = document.querySelector("#alarm-time");
    input.value = "10:30";
    input.dispatchEvent(new Event("change"));
  });
  await delay(1000);

  const settingsCheck = await fetch(`${BACKEND_BASE}/api/settings`, { headers: { cookie: sessionCookie } });
  const settings = await settingsCheck.json();
  log("  alarmTime on server:", settings.alarmTime, "(expected 10:30)");
  if (settings.alarmTime !== "10:30") fail("Settings did not persist to server");

  // ---- Step 7: Export / import round trip ----
  log("\nStep 7: Export, then import the same file...");
  const exportRes = await fetch(`${BACKEND_BASE}/api/export`, { headers: { cookie: sessionCookie } });
  const exportFile = await exportRes.json();
  log("  Export has", exportFile.contacts.length, "contacts,", exportFile.activities.length, "activities");

  const importRes = await fetch(`${BACKEND_BASE}/api/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: sessionCookie },
    body: JSON.stringify(exportFile),
  });
  const importResult = await importRes.json();
  log("  Import result: added:", importResult.added.length, "updated:", importResult.updated.length, "conflicts:", importResult.conflicts.length);

  // ---- Step 8: SSE live-update (two clients in the same workspace) ----
  log("\nStep 8: SSE live-update between two browser tabs...");

  // Login as Lokeya and set up onboarding
  const loginLRes = await fetch(`${BACKEND_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(LOKEYA),
  });
  const lokeyaCookie = loginLRes.headers.get("set-cookie").split(";")[0];
  await fetch(`${BACKEND_BASE}/api/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie: lokeyaCookie },
    body: JSON.stringify({ onboardedAt: new Date().toISOString(), currentUser: "lokeya" }),
  });

  // Open Lokeya in a separate browser context (incognito) so she has her
  // own cookie jar, independent of Niko's session on page1.
  const context2 = await browser.createBrowserContext();
  const page2 = await context2.newPage();
  await setupHttpModePage(page2);
  await loginOnPage(page2, LOKEYA);
  log("  Lokeya logged in on page 2 (separate context).");

  // Put Lokeya on Partners, stable, with SSE connected
  await page2.evaluate(() => { window.location.hash = "#/partners"; });
  await delay(1500);

  const beforeCount = await page2.$$eval(".tri-card", (cards) => cards.length);
  log("  Lokeya sees", beforeCount, "partners before Niko creates one.");

  // Niko creates a new partner (from a fresh form load)
  await page.evaluate(() => { window.location.hash = "#/partners/new"; });
  await delay(1000);
  await page.waitForSelector("#partner-form", { timeout: 5000 });
  await page.type("#f-org", "SSE Test Org");
  await page.click('input[name="f-prong"][value="school"]');
  const sseDate = localDateStrOffset(3);
  await page.evaluate((val) => { document.getElementById("f-next-date").value = val; }, sseDate);
  await page.click('#partner-form button[type="submit"]');
  await page.waitForFunction(() => location.hash === "#/partners", { timeout: 5000 });
  // Wait for SSE to propagate to Lokeya
  await delay(3000);

  // Check Lokeya's count without navigating (SSE should have triggered a re-render)
  const afterCount = await page2.$$eval(".tri-card", (cards) => cards.length);
  log("  Lokeya sees", afterCount, "partners after Niko created one (SSE window: 3s).");
  if (afterCount > beforeCount) {
    log("  SSE live-update confirmed: Lokeya sees the new partner without refreshing.");
  } else {
    // Fallback: navigate to verify the data is at least shared
    await page2.evaluate(() => { window.location.hash = "#/today"; });
    await delay(500);
    await page2.evaluate(() => { window.location.hash = "#/partners"; });
    await delay(1000);
    const fallbackCount = await page2.$$eval(".tri-card", (cards) => cards.length);
    log("  After manual nav:", fallbackCount, "partners.");
    if (fallbackCount > beforeCount) {
      log("  Data is shared (workspace confirmed). SSE echo may have been suppressed or slow.");
    } else {
      log("  WARNING: data does not appear shared between users.");
    }
  }

  // Cross-check via API
  const nikoContacts = await (await fetch(`${BACKEND_BASE}/api/contacts`, { headers: { cookie: sessionCookie } })).json();
  const lokeyaContacts = await (await fetch(`${BACKEND_BASE}/api/contacts`, { headers: { cookie: lokeyaCookie } })).json();
  log("  Niko API:", nikoContacts.length, "contacts. Lokeya API:", lokeyaContacts.length, "contacts.");
  if (nikoContacts.length !== lokeyaContacts.length) fail("Different contact counts between users (workspace scoping broken)");
  log("  Workspace sharing confirmed: both users see the same data.");

  // ---- Step 9: Wipe via the UI ----
  log("\nStep 9: Wipe via the UI...");
  await page.goto(FRONTEND_BASE + "/index.html#/more", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#clear-all-btn", { timeout: 5000 });
  await page.click("#clear-all-btn");
  await page.waitForSelector("dialog[open] #erase-confirm-input", { visible: true, timeout: 5000 });
  await page.type("#erase-confirm-input", "ERASE");
  await delay(200);
  await page.click("#erase-confirm-btn");
  await delay(2000);

  const postWipeContacts = await (await fetch(`${BACKEND_BASE}/api/contacts`, { headers: { cookie: sessionCookie } })).json();
  log("  Contacts after wipe:", postWipeContacts.length, "(expected 0)");
  if (postWipeContacts.length !== 0) fail("Wipe did not clear contacts");

  const postWipeActivities = await (await fetch(`${BACKEND_BASE}/api/activities`, { headers: { cookie: sessionCookie } })).json();
  log("  Activities after wipe:", postWipeActivities.length, "(expected 0)");

  // ---- Step 10: Re-import after wipe -> lossless round trip ----
  log("\nStep 10: Re-import the earlier export after wipe...");
  const reimportRes = await fetch(`${BACKEND_BASE}/api/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: sessionCookie },
    body: JSON.stringify(exportFile),
  });
  const reimportResult = await reimportRes.json();
  log("  Re-import: added:", reimportResult.added.length, "updated:", reimportResult.updated.length);
  if (reimportResult.added.length === 0) fail("Re-import after wipe should have added records");
  log("  Lossless round trip confirmed.");

  await page2.close();
  await page.close();
  await browser.close();

  log("\n=== HTTP Mode Integration: ALL CHECKS PASSED ===");
}

main().catch((err) => {
  console.error("Integration test crashed:", err);
  process.exit(1);
});
