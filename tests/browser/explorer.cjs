// Use the generated contract as-is. No request can reach a live API operation.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const spec=require("../../docs/api/openapi.json");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    await page.setViewport({width:1366,height:768});
    page.setDefaultTimeout(4500);
    let role="manager",reads=0,writes=0;
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const path=new URL(r.url()).pathname;
      if(!path.startsWith("/api/v1/"))return r.continue();
      if(r.method()!=="GET")writes++;
      if(path.endsWith("/schema"))reads++;
      const body=path.endsWith("/session")?{user:{role,display_name:"Demo"},period_id:"demo"}:
        path.endsWith("/schema")?spec:path.endsWith("/notifications")?
          {items:[{kind:"evidence_completed",id:"1",created_at:"2032-01-01T12:00:00Z"}],total:1}:{items:[],total:0};
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
    });
    const url=process.env.WEB_ORIGIN+"/api-explorer";
    await page.goto(url);
    await page.waitForSelector("[data-api-search]");
    await page.type("[data-api-search]","createAccount");
    await page.locator('[data-operation="createAccount"]').click();
    await page.waitForFunction(()=>document.querySelector("[data-api-detail]")?.textContent.includes("Idempotency-Key"));
    assert.ok(await page.$eval("[data-api-detail]",el=>el.textContent.includes("display_name")));
    await page.select(".appBar [data-language]","ar");
    assert.equal(await page.$eval("[data-api-search]",el=>el.value),"createAccount");
    assert.match(await page.$eval("[data-api-detail]",el=>el.innerText),/الاستجابات/);
    assert.equal(await page.$eval(".axPath code",el=>getComputedStyle(el).direction),"ltr");
    await page.click("[data-bell]");
    await page.waitForSelector("[data-notice=evidence_completed]");
    assert.match(await page.$eval(".liveInbox",el=>el.innerText),/معالجة الأدلة/);
    await page.click("[data-feed=Unread]");
    await page.keyboard.press("Escape");
    await page.select(".appBar [data-language]","en");
    await page.locator('[data-api-model="Account"]').click();
    await page.waitForFunction(()=>document.querySelector("[data-api-model-detail]")?.textContent.includes("is_active"));
    await page.goBack();
    await page.waitForSelector("[data-api-detail]");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    role="analyst";
    const prior=reads;
    await page.goto(url);
    await page.waitForSelector("main [role=alert]");
    assert.equal(reads,prior);
    assert.equal(writes,0);
    console.log("PASS API explorer, operations, linked schemas, browser history, role and no writes");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
