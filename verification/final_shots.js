// Non-full-page (real-viewport) screenshots for the final visual grading pass.
const puppeteer = require("puppeteer-core");
const path = require("path");
const fs = require("fs");
const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", defaultViewport: { width: 390, height: 844 } });
  const page = await browser.newPage();
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });
  await page.click("#ob-skip");
  await page.waitForFunction(() => location.hash === "#/today");
  await page.goto(BASE + "/index.html#/more", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form, #export-backup");
  await page.screenshot({ path: path.join(OUT, "viewport-more.png") });

  await page.goto(BASE + "/index.html#/partners/new", { waitUntil: "networkidle0" });
  await page.waitForSelector("#partner-form");
  await page.screenshot({ path: path.join(OUT, "viewport-partner-form.png") });
  await browser.close();
})();
