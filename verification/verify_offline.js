// V13: does the app cold-start offline once the service worker has precached
// the shell? Register normally, wait for activation, go offline, hard reload.
const puppeteer = require("puppeteer-core");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://localhost:5173";

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", defaultViewport: { width: 390, height: 844 } });
  const page = await browser.newPage();
  await page.goto(BASE + "/index.html", { waitUntil: "networkidle0" });

  await page.waitForFunction(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.length > 0 && regs[0].active;
  }, { timeout: 15000 });
  console.log("Service worker active.");

  const client = await page.target().createCDPSession();
  await client.send("Network.enable");
  await client.send("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  console.log("Network set to offline.");

  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#app-root:not([style*='display: none'])", { timeout: 8000 });
  const title = await page.title();
  const bodyHasContent = await page.evaluate(() => document.getElementById("app-root").innerHTML.length > 500);
  console.log("Offline reload OK. Title:", title, "| app-root has content:", bodyHasContent);

  await browser.close();
})().catch((e) => { console.error("OFFLINE VERIFICATION FAILED:", e); process.exit(1); });
