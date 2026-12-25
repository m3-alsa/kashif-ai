const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
(async()=>{
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{
  const page=await browser.newPage();
  await page.setViewport({width:1366,height:768});
  await page.setRequestInterception(true);
  page.on("request",req=>new URL(req.url()).pathname.startsWith("/api/")?
    req.respond({status:403,contentType:"application/json",body:'{"code":"sign_in_required"}'}):req.continue());
  await page.goto(process.env.WEB_ORIGIN+"/login");
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:4000});
  await wait("[name=login]");
  await page.type("[name=login]","sample");
  await page.select("[data-language]","ar");
  await wait("html[lang=ar][dir=rtl]");
  assert.equal(await page.$eval("[name=login]",el=>el.value),"sample");
  await page.reload();
  await wait("html[dir=rtl] .credentials");
  assert.equal(await page.$eval("h1",el=>el.textContent),"تسجيل الدخول");
  await page.select("[data-language]","en");
  await wait("html[dir=ltr]");
  assert.equal(await page.$eval("h1",el=>el.textContent),"Sign in");
  console.log("PASS login locale, persistence, direction and draft preservation");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
