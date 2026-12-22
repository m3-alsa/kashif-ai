// Run against the local documentation with an existing Puppeteer and Chrome installation.
const puppeteer = require("puppeteer");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

async function verify(page, width) {
  const url = pathToFileURL(join(__dirname, "index.html")).href;
  await page.setViewport({ width, height: 900 });
  await page.goto(url);
  const count = () => page.$$eval("article:not([hidden])", rows => rows.length);
  assert.equal(await count(), 31);
  const expected = { tasks: 31, schema: 12, Z: 14, N: 17, all: 74 };
  for (const [tab, total] of Object.entries(expected)) {
    const selector = '[data-tab="' + tab + '"]';
    await page.click(selector);
    await page.waitForSelector('[aria-pressed=true]' + selector);
    assert.equal(await count(), total);
    assert.ok(await page.evaluate(() => {
      document.querySelectorAll("details").forEach(panel => panel.open = true);
      return document.documentElement.scrollWidth <= window.innerWidth;
    }), tab + " overflows at " + width);
  }
  // Search includes the early preview as well as the primary contract owner.
  await page.type("input", "confirmTask");
  assert.equal(await count(), 2);
  await page.click('article[id="D06.4"] a[href="#D06"]');
  await page.waitForSelector('article[id="D06"]:not([hidden])');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector("input").value === "confirmTask");
  assert.equal(await count(), 2);
  await page.goto(url + "#N04");
  await page.waitForSelector("article[id=N04]:not([hidden])");
  await page.click('#N04 a[href="#D04.1"]');
  await page.waitForSelector('article[id="D04.1"]:not([hidden])');
  console.log("DEV01 browser OK", width);
}

async function main() {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
    args: ["--disable-background-networking", "--disable-sync", "--no-first-run"]
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.setOfflineMode(true);
    for (const width of [1440, 1024, 390]) await verify(page, width);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
