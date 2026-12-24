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
    // A valid-looking JSON body with the wrong HTTP status must never pass review.
    await page.setRequestInterception(true);
    let mock=201;
    page.on("request",r=>{
      if(mock && new URL(r.url()).pathname==="/health/ready/"){
        if(mock==="timeout") return;
        return r.respond({status:mock,contentType:"application/json",body:'{"ready":true}'});
      }
      return r.continue();
    });
    const live = await page.goto((process.env.WEB_ORIGIN || "http://127.0.0.1:4174") + "/readiness");
    assert.equal(live.status(),200);
    await page.waitForSelector("main .unavailable",{timeout:7000});
    for (const status of [500,"timeout",null]) {
      mock=status;
      await page.click("main button");
      await page.waitForSelector(status?"main .unavailable":"main .ready",{timeout:7000});
    }
    const real=await page.evaluate(async()=>{
      const response=await fetch("/health/ready/",{cache:"no-store"});
      return [response.status,(await response.json()).ready];
    });
    assert.deepEqual(real,[200,true],"Development review requires a successful database probe");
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
    await page.waitForSelector("main .ready");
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
