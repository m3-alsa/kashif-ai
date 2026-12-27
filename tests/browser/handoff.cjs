// S27 + S35. Real API and worker, never aimed at a development account.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const base = process.env.WEB_ORIGIN;
assert.equal(process.env.KASHIF_TEST_UI, "1");
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const click = (page, selector) => page.locator(selector).click();
const wait = (page, selector) => page.waitForSelector(selector, {visible:true});
const scope = "?case="+data.case+"&period="+data.period;
const job = "/api/v1/engagements/"+data.case;

// Screenshots are opt-in and limited to this disposable project. Restore the
// language and viewport before testing English accessible names and history.
async function captureConsole(page, name) {
  if(process.env.CAPTURE_CONSOLE!=="1")return;
  await page.setViewport({width:1440,height:980});
  await page.select(".appBar [data-language]","ar");
  await wait(page,"html[dir=rtl] .appBar");
  await page.evaluate(async()=>{document.activeElement.blur();await document.fonts.ready;});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:".local/console-"+name+"-ar.png"});
  await page.select(".appBar [data-language]","en");
  await page.setViewport({width:1366,height:768});
}

async function login(browser, account) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", e=>console.error("Browser error", e.message));
  page.on("requestfailed",r=>console.log("Failed",new URL(r.url()).pathname,r.failure()?.errorText));
  const times = new WeakMap();
  page.on("request",req=>times.set(req,Date.now()));
  page.on("response", r=>{
    const elapsed = Date.now()-times.get(r.request());
    if(r.url().includes("/api/") && elapsed>1000)
      console.log("Slow",new URL(r.url()).pathname,Math.round(elapsed));
    if(r.status()>=400) console.log("API status",r.status(),new URL(r.url()).pathname);
  });
  await page.setViewport({width:1366,height:768});
  await page.goto(base+"/");
  await wait(page,"input[name=login]");
  await page.type("input[name=login]",account.login);
  await page.type("input[name=password]",account.password);
  await click(page,"button[type=submit]");
  await wait(page,"[data-dashboard]");
  return page;
}

async function history(page) {
  const list = base+"/findings"+scope+"&q=Office&page=3";
  await page.goto(list);
  console.log("S27: opened the register");
  await wait(page,'[data-page="3"][aria-current="page"]');
  await captureConsole(page,"findings");
  const ids = await page.$$eval("a[data-finding]",rows=>rows.map(el=>el.dataset.finding));
  assert.equal(ids.length,8);
  const id = ids.at(-1);
  await click(page,'a[data-finding="'+id+'"]');
  await wait(page,"a[data-source]");
  await page.$eval("a[data-source]",el=>el.scrollIntoView({block:"center"}));
  await click(page,"a[data-source]");
  await wait(page,"[data-origin] .frValue");
  await wait(page,"[data-origin] .k-terminal__highlight");
  await captureConsole(page,"source");
  const link = page.url();
  await page.goBack();
  await page.waitForFunction(()=>document.activeElement?.hasAttribute("data-source"));
  await page.goBack();
  await page.waitForFunction(key=>document.activeElement?.dataset.finding===key,{},id);
  assert.equal(page.url(),list);
  await page.goForward();
  await wait(page,"a[data-source]");
  await page.goForward();
  await wait(page,"[data-origin] .frValue");
  assert.equal(page.url(),link);
  console.log("S27: page 3, field source, back twice with focus, forward twice");
  return link;
}

// An applied report changes the register while an analyst is writing a verdict in another tab.
async function arrivals(staff) {
  await staff.goto(base+"/findings"+scope);
  await wait(staff,"a[data-finding]");
  await click(staff,"a[data-finding]");
  await click(staff,"[data-mode=verdict]");
  await wait(staff,"[data-reason]");
  const detail=staff.url(),text="Keep the analyst's provisional explanation";
  await staff.select("[data-verdict]","inconclusive");
  await staff.type("[data-reason]",text);
  assert.match(await staff.$eval(".frTotals",el=>el.textContent),/48 unique/);
  const intake=await staff.browserContext().newPage();
  await intake.setViewport({width:1366,height:768});
  await intake.bringToFront();
  await staff.waitForFunction(()=>document.hidden,{polling:50});
  await intake.goto(base+"/files"+scope);
  await click(intake,"[data-upload]");
  await wait(intake,"dialog[open] input[type=file]");
  await intake.$eval("dialog[open] input[type=file]",input=>{
    const transfer=new DataTransfer();
    const row={"template-id":"new-office","matched-at":"https://office.example/new-report",
               info:{name:"Office arrival",severity:"medium"}};
    transfer.items.add(new File([JSON.stringify(row)+"\n"],"arrival.jsonl",{type:"application/x-ndjson"}));
    input.files=transfer.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await click(intake,"dialog[open] button[type=submit]:enabled");
  await wait(intake,'[data-selected="3"]');
  await intake.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.value);
  assert.match(await intake.$eval("[data-start-reading]",el=>el.textContent),/Prepare.*read/);
  await intake.type("[data-read-reason]","Office update");
  assert.ok(await intake.$eval("[data-start-reading]",button=>button.getBoundingClientRect().bottom<=innerHeight));
  await intake.screenshot({path:".local/guided-read.png"});
  console.log("S27: new JSONL receipt with one compatible published reader");
  await click(intake,"[data-start-reading]:enabled");
  await intake.waitForSelector("[data-reading-state=complete]",{timeout:60000});
  assert.equal(await intake.$("[data-applied]"),null);
  await click(intake,"[data-compare]");
  await wait(intake,"[data-apply]:enabled");
  assert.ok(await intake.$eval("[data-apply]",el=>{
    const r=el.getBoundingClientRect();
    return r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+10,r.y+10));
  }),"apply action outside the laptop viewport");
  await intake.screenshot({path:".local/guided-comparison.png"});
  await click(intake,"[data-apply]:enabled");
  await wait(intake,"[data-applied]");
  await click(intake,"[data-findings-link]");
  await wait(intake,"a[data-finding]");
  assert.equal((await intake.$$("a[data-finding]")).length,1);
  assert.match(await intake.$eval("a[data-finding]",el=>el.textContent),/Office arrival/);
  console.log("S27: verified copy, read, manual comparison, apply and filtered result");
  await staff.bringToFront();
  await wait(staff,"[data-reason]");
  await staff.waitForFunction(()=>document.querySelector(".frTotals")?.textContent.includes("49 unique"));
  const cancel=new Promise(resolve=>staff.once("dialog",async d=>{await d.dismiss();resolve();}));
  await staff.evaluate(()=>window.history.back());
  await Promise.race([cancel,new Promise((_,reject)=>setTimeout(()=>reject(Error("Missing exit warning")),5000))]);
  await staff.waitForFunction(url=>location.href===url,{},detail);
  assert.equal(await staff.$eval("[data-reason]",el=>el.value),text);
  assert.equal(await staff.$eval("[data-verdict]",el=>el.value),"inconclusive");
  assert.match(await intake.$eval("a[data-finding]",el=>el.textContent),/Office arrival/);
  await intake.close();
  staff.once("dialog",d=>d.accept());
  await click(staff,"[data-mode=evidence]");
  await wait(staff,"a[data-source]");
  console.log("S27: 48 to 49 unique, second tab retained, verdict and text survive cancelled back");
}

async function transfer(manager) {
  const result = await manager.evaluate(async (route,account_id)=>{
    const get = async url=>(await fetch(url)).json();
    const session = await get("/api/v1/auth/session");
    const csrf = await get("/api/v1/auth/csrf");
    const current = await get(route);
    const response = await fetch(route+"/assignments",{
      method:"POST",headers:{"Content-Type":"application/json","X-CSRFToken":csrf.csrf_token,
        "X-Period-ID":session.period_id,"X-Expected-Version":String(current.version),
        "Idempotency-Key":crypto.randomUUID()},
      body:JSON.stringify({role:"analyst", account_id, reason:"Office reassignment"})
    });
    return {status:response.status, id:(await response.json()).id};
  },job,data.replacement.id);
  assert.equal(result.status,201);
  assert.ok(result.id && result.id!==data.period);
  return result.id;
}

async function panels(page) {
  const sorted = [...data.receipts].sort((a,b)=>a.position-b.position);
  for (const [index, r] of sorted.entries()) {
    const slot = '[data-slot="'+index+'"] ';
    await click(page,'[data-pin="'+r.position+'"]');
    await click(page,slot+'[data-tab="outputs"]');
    await wait(page,slot+"[data-open-reading]");
    const url = new URL(await page.$eval(slot+"[data-open-reading]",a=>a.href));
    assert.equal(url.searchParams.get("receipt"),r.id);
    assert.equal(url.searchParams.get("reading"),r.reading);
    assert.equal(url.searchParams.get("attempt"),r.attempt);
  }
  await click(page,"[data-save-layout]");
  await wait(page,"[data-saved]");
}

async function run() {
  const browser = await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH,
    args:["--disable-background-networking","--no-first-run","--disable-sync"]});
  try {
    const manager = await login(browser,data.manager);
    if(process.env.CAPTURE_CONSOLE==="1"){
      await wait(manager,"[data-home-summary]");
      await click(manager,"[data-home-summary]");
      await wait(manager,"[data-case-totals]");
      await captureConsole(manager,"manager");
    }
    const staff = await login(browser,data.analyst);
    let source, historyError;
    try {
      source = await history(staff);
    } catch (error) {
      console.error(error);
      historyError = error;
      await staff.screenshot({path:".local/s27-error.png"});
    }
    await arrivals(staff);
    const workspace = base+"/workspace"+scope;
    await staff.goto(workspace);
    await panels(staff);
    const cdp = await staff.createCDPSession();
    await cdp.send("Network.enable");
    const live = new Set();
    cdp.on("Network.webSocketHandshakeResponseReceived",e=>{
      if(e.response.status===101) live.add(e.requestId);
    });
    cdp.on("Network.webSocketClosed",e=>live.delete(e.requestId));
    await staff.goto(workspace);
    await wait(staff,'[data-slot="1"] [data-open-reading]');
    assert.equal((await staff.$$("[data-window]")).length,2);
    assert.ok(live.size,"workspace was not live");
    console.log("S35: restored two distinct outputs on live connection");
    await staff.setOfflineMode(true);
    await staff.waitForFunction(()=>!navigator.onLine&&!document.querySelector("[data-window]"));
    assert.equal(await staff.evaluate(url=>fetch(url,{cache:"no-store"}).then(()=>true,()=>false),job),false);
    const period = await transfer(manager);
    for(let i=0;live.size&&i<50;i++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(live.size,0,"socket survived offline transition");
    const denied = staff.waitForResponse(r=>r.url().includes(job+"/workspace")&&[403,404].includes(r.status()));
    await staff.setOfflineMode(false);
    await denied;
    await wait(staff,"main [role=alert]");
    assert.equal(await staff.$("[data-window]"),null);
    await staff.reload();
    await wait(staff,"main [role=alert]");
    assert.equal(await staff.$("[data-open-reading]"),null);
    if(source) {
      await staff.goto(source);
      await wait(staff,"main [role=alert]");
      assert.equal(await staff.$("[data-origin]"),null);
    }
    for(const path of ["submissions/"+data.version+"/items","receipts/"+data.receipts[0].id]) {
      const code = await staff.evaluate(async (path,period)=>(await fetch("/api/v1/"+path,
        {headers:{"X-Period-ID":period}})).status,path,data.period);
      assert.ok([403,404].includes(code),"previous assignment still has access");
    }
    console.log("S35: transfer offline, denial on reconnect, reload, history link, receipt and frozen items");
    const next = await login(browser,data.replacement);
    await next.goto(base+"/workspace?case="+data.case+"&period="+period);
    await wait(next,"[data-pin]");
    assert.equal(await next.$("[data-window]"),null,"inherited another person's pins");
    await panels(next);
    const reviewer = await login(browser,data.reviewer);
    await reviewer.goto(base+"/submissions?case="+data.case+"&period="+data.review+"&version="+data.version);
    await wait(reviewer,"[data-frozen-item] summary");
    const occurrences = await reviewer.$$("[data-frozen-item] > summary");
    assert.equal(occurrences.length,1,"the two records belong to one batch and finding");
    for(const summary of occurrences) await summary.click();
    const citations = await reviewer.$$eval("[data-citation]",rows=>rows.map(el=>el.textContent));
    assert.equal(citations.filter(text=>text.includes("matched-at")).length,2);
    for(const r of data.receipts) {
      const found = citations.find(t=>t.includes("matched-at")&&t.includes(r.id));
      assert.ok(found,"missing file citation");
      for(const expected of ["EV-"+String(r.number).padStart(3,"0"),"office.jsonl","line "+r.line+" / matched-at",
                             "Attempt 1",r.reading,r.attempt,r.digest]) {
        assert.ok(found.includes(expected),"citation mismatch: "+expected);
      }
    }
    await click(reviewer,"[data-citation] summary");
    await wait(reviewer,"[data-citation] dl");
    console.log("S35: independent replacement and frozen sources for both files verified");
    if(historyError) throw historyError;
  } finally {
    // Release the isolated tabs and their live sockets before tearing down the HTTP server.
    try {
      await Promise.all(browser.browserContexts().filter(c=>c!==browser.defaultBrowserContext()).map(c=>c.close()));
    } finally {
      await browser.close();
    }
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
