// v3 smoke test (Lysithea, dev-only): boots fresh, walks sign-up (3 beats),
// onboarding skip, Today, Partners, Events, Settings, sign-out, sign-in.
// Not the full verification suite; a fast "does it even load" pass.
const puppeteer = require("puppeteer-core");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5175";

const errors = [];

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--window-size=390,900"],
    defaultViewport: { width: 390, height: 900 },
  });
  const page = await browser.newPage();
  page.on("console", (msg) => { if (msg.type() === "error") { const t = "console: " + msg.text(); errors.push(t); console.log("!!", t); } });
  page.on("pageerror", (err) => { const t = "pageerror: " + err.message; errors.push(t); console.log("!!", t); });

  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 5000 });
  console.log("Boot OK");

  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  console.log("Signed-out lands on #/signin OK");

  const navVisible = await page.evaluate(() => {
    const nav = document.getElementById("nav-wrap");
    return nav.innerHTML.length; // rendered but should be display:none, check via computed style
  });
  const navDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("nav-wrap")).display);
  console.log("nav-wrap innerHTML length (should be 0):", navVisible, "display:", navDisplay);

  // ---- Sign up ----
  const smokeUser = "smoketest" + Date.now();
  const smokePass = "correcthorsebatterystaple";
  await page.click('a[href="#/signup"]');
  await page.waitForSelector("#signup-form");
  await page.type("#su-username", smokeUser);
  await page.type("#su-password", smokePass);
  await page.click("#signup-submit");
  await page.waitForSelector(".vault", { timeout: 5000 });
  const pinText = await page.$eval(".pindisp", (el) => el.textContent.trim());
  console.log("Vault PIN shown:", pinText, "length (no dashes):", pinText.replace(/-/g, "").length);

  // Try continue without checking the box: should show the hint, not silently do nothing.
  await page.click("#pin-continue-btn");
  const hintVisible = await page.$eval("#pin-confirm-hint", (el) => !el.hidden);
  console.log("N1 hint shows on premature continue:", hintVisible);

  await page.click("#pin-confirm-checkbox");
  await page.click("#pin-continue-btn");
  // Niko's UX ruling (v3 trial-fix round): continue now signs out and lands
  // on #/signin with a confirmation banner, instead of straight into the app.
  await page.waitForFunction(() => location.hash.startsWith("#/signin"), { timeout: 5000 });
  const confirmVisible = await page.$eval(".auth-confirm", (el) => !!el.textContent.trim()).catch(() => false);
  console.log("Sign-in confirmation banner visible after account creation:", confirmVisible);
  await page.type("#si-username", smokeUser);
  await page.type("#si-password", smokePass);
  await page.click("#signin-submit");
  await page.waitForFunction(() => location.hash === "#/onboarding" || location.hash === "#/today", { timeout: 5000 });
  console.log("Post-signin hash:", await page.evaluate(() => location.hash));

  // Skip onboarding if present
  const obSkip = await page.$("#ob-skip");
  if (obSkip) {
    await obSkip.click();
    await page.waitForFunction(() => location.hash === "#/today", { timeout: 5000 });
  }
  console.log("Landed on Today OK, hash:", await page.evaluate(() => location.hash));

  // ---- Walk core routes signed in ----
  const routes = ["#/partners", "#/events", "#/log", "#/settings", "#/settings/account", "#/settings/recovery-pin"];
  for (const r of routes) {
    await page.goto(BASE + "/index.html" + r, { waitUntil: "networkidle0" });
    await new Promise((res) => setTimeout(res, 150));
    const h1 = await page.$eval("h1", (el) => el.textContent).catch(() => "(no h1)");
    console.log(`${r} -> h1: "${h1}"`);
  }

  // ---- Desktop width: rail nav shows, tabbar hides ----
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + "/index.html#/today", { waitUntil: "networkidle0" });
  await new Promise((res) => setTimeout(res, 200));
  const tabbarDisplay = await page.evaluate(() => getComputedStyle(document.querySelector(".tabbar")).display);
  const railDisplay = await page.evaluate(() => getComputedStyle(document.querySelector(".rail-nav")).display);
  console.log("Desktop width: tabbar display (want none):", tabbarDisplay, "rail-nav display (want flex):", railDisplay);
  const contextualLabel = await page.$eval("#rail-contextual-label", (el) => el.textContent.trim()).catch(() => "(missing)");
  console.log("Rail contextual label on Today:", contextualLabel);

  await page.goto(BASE + "/index.html#/partners", { waitUntil: "networkidle0" });
  await new Promise((res) => setTimeout(res, 200));
  const railListVisible = await page.evaluate(() => {
    const el = document.getElementById("desktop-list-rail");
    return el && el.innerHTML.length > 0;
  });
  console.log("Desktop Partners list-rail populated:", railListVisible);

  // ---- Sign out ----
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + "/index.html#/settings/account", { waitUntil: "networkidle0" });
  await page.waitForSelector("#sign-out-btn");
  await page.click("#sign-out-btn");
  await page.waitForFunction(() => location.hash === "#/signin", { timeout: 5000 });
  console.log("Sign out -> #/signin OK");

  console.log("Errors captured:", errors.length);
  if (errors.length) console.log(JSON.stringify(errors, null, 2));

  await browser.close();
  if (errors.length) process.exit(1);
}

main().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
