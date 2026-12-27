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
  await page.type("[name=password]","local-test");
  await page.click(".loginSecret button");
  assert.equal(await page.$eval("[name=password]",el=>el.type),"text");
  await page.click(".loginSecret button");
  assert.equal(await page.$eval("[name=password]",el=>el.type),"password");
  await page.select("[data-language]","ar");
  await wait("html[lang=ar][dir=rtl]");
  assert.equal(await page.$eval("[name=login]",el=>el.value),"sample");
  await page.reload();
  await wait("html[dir=rtl] .credentials");
  assert.equal(await page.$eval("h1",el=>el.textContent),"تسجيل الدخول");
  await page.select("[data-language]","en");
  await wait("html[dir=ltr]");
  assert.equal(await page.$eval("h1",el=>el.textContent),"Sign in");
  await page.goto(process.env.WEB_ORIGIN+"/sample");
  await wait(".workspace tbody .state");
  const statuses=()=>page.$$eval(".workspace tbody .state",nodes=>nodes.map(el=>el.textContent));
  const original=await statuses();
  assert.deepEqual(original.slice(0,2),["Open","In review"]);
  await page.select(".workspace [data-language]","ar");
  await wait("html[dir=rtl] .workspace");
  assert.deepEqual((await statuses()).slice(0,5),["مفتوحة","قيد المراجعة","مفتوحة","مفتوحة","تم الحل"]);
  await page.type(".workspace input[type=search]","تم الحل");
  await page.waitForFunction(()=>document.querySelectorAll(".workspace tbody .state").length>0&&
    [...document.querySelectorAll(".workspace tbody .state")].every(el=>el.textContent==="تم الحل"),{timeout:3000});
  await page.select(".workspace [data-language]","en");
  await wait("html[dir=ltr] .workspace");
  assert.ok((await statuses()).length>0);
  assert.ok((await statuses()).every(label=>label==="Resolved"));
  console.log("PASS sample bilingual statuses, search and direction");
  console.log("PASS login locale, persistence, direction and draft preservation");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
