// Smoke test for a running local Vite preview. Requires an external Puppeteer install.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");

async function main() {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
    args: ["--disable-background-networking", "--disable-sync", "--no-first-run"],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto((process.env.WEB_ORIGIN || "http://127.0.0.1:4174") + "/readiness");
    await page.waitForSelector(".ready");
    assert.ok(await page.evaluate(() => document.images[0].naturalWidth > 0));
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 850 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      console.log("Readiness rendered at", width);
    }
    await page.setOfflineMode(true);
    await page.click("main button");
    await page.waitForSelector(".unavailable");
    await page.setOfflineMode(false);
    await page.click("main button");
    await page.waitForSelector(".ready");
    assert.deepEqual(errors, []);
    console.log("Offline rejection and live reconnect OK");
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

