/** Exercise real parser results without creating or changing any customer records. */
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const {execFileSync}=require("node:child_process");
const results=JSON.parse(execFileSync("python",["-B","-c",
  "import json,sys;sys.path.insert(0,'apps/server');from findings.training import exercise,SCENARIOS;print(json.dumps({k:exercise(k) for k in SCENARIOS}))"],{encoding:"utf8"}));
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[];
    page.setDefaultTimeout(8500);
    page.on("pageerror",e=>errors.push(e.message));
    await page.setViewport({width:1366,height:768});
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const body=url.pathname.endsWith("/session")?{user:{role:"analyst",display_name:"Demo analyst"},period_id:"demo"}:
        url.pathname.endsWith("/training/results")?results[url.searchParams.get("exercise")]:{items:[],total:0};
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
    });
    const click=s=>page.locator(s).click();
    const rows=n=>page.waitForFunction(n=>document.querySelectorAll("a[data-finding]").length===n,{},n);
    const fits=()=>page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&
      document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector(".frScroll").clientHeight>130);
    await page.goto(process.env.WEB_ORIGIN+"/training");
    await page.waitForSelector("[data-exercise=deduplicate]");
    const lang=value=>page.select(".appBar [data-language]",value);
    await lang("ar");
    assert.doesNotMatch(await page.$eval(".rgLab",el=>el.innerText),/[a-z]/i);
    await click("[data-exercise=deduplicate]");
    await rows(20);
    assert.ok(await fits());
    assert.match(await page.$eval(".frDesk",el=>el.innerText),/نظام تشغيل غير مدعوم/);
    await page.screenshot({path:".local/training-ar.png"});
    await lang("en");
    await page.screenshot({path:".local/training-list.png"});
    await click('button[aria-label^="Bookmark "]');
    await click('[aria-label="Bookmarked findings"]');
    await rows(1);
    const csv=await page.evaluate(async()=>{
      const original=HTMLAnchorElement.prototype.click;
      // Inspect the exact Blob linked for download without issuing a CSP-blocked blob: fetch.
      const create=URL.createObjectURL,files=new Map();
      let data;
      URL.createObjectURL=blob=>{
        const url=create.call(URL,blob);
        files.set(url,blob);
        return url;
      };
      HTMLAnchorElement.prototype.click=function(){data=files.get(this.href)?.text();};
      try{document.querySelector(".rgDownload").click();return await data;}
      finally{HTMLAnchorElement.prototype.click=original;URL.createObjectURL=create;}
    });
    assert.equal(csv.split("\r\n").length,2);
    assert.match(csv,/gateway.example/);
    await click("a[data-finding]");
    await page.waitForSelector(".rgTrace");
    assert.equal((await page.$$(".rgTrace")).length,2);
    await lang("ar");
    assert.match(await page.$eval(".rgTrace",el=>el.innerText),/الحقول المطبّعة/);
    await lang("en");
    await click('[aria-label="Close finding"]');
    await click('[aria-label="Clear filters"]');
    await rows(20);
    await click('[data-col="severity"] button');
    await page.waitForSelector('th[aria-sort="ascending"]');
    await click('[data-column-toggle]');
    await click('[data-layout-column="severity"] input[type=checkbox]');
    await page.keyboard.press("Escape");
    assert.equal(await page.$('th[data-col="severity"]'),null);
    await click("a[data-finding]");
    await page.waitForSelector(".rgTrace");
    await page.goBack();
    await rows(20);
    assert.equal(await page.$('th[data-col="severity"]'),null);
    assert.equal(await page.$eval('[aria-label="Bookmarked findings"]',el=>el.textContent),"1");
    await page.setViewport({width:1280,height:720});
    assert.ok(await fits());
    await page.goto(process.env.WEB_ORIGIN+"/training?exercise=partial");
    await rows(8);
    assert.match(await page.$eval(".frTotals",el=>el.textContent),/2 rejected/);
    await page.goto(process.env.WEB_ORIGIN+"/training?exercise=normalize");
    await rows(12);
    await page.goto(process.env.WEB_ORIGIN+"/sample");
    await page.waitForSelector(".tablePanel");
    await page.select("header [data-language]","ar");
    assert.equal(await page.$eval("html",el=>el.dir),"rtl");
    assert.match(await page.$eval(".tablePanel",el=>el.innerText),/نظام تشغيل غير مدعوم/);
    assert.doesNotMatch(await page.$eval(".tablePanel thead",el=>el.innerText),/[a-z]/i);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.doesNotMatch(await page.$eval("[data-sample-shell]",el=>el.innerText),/Critical|Medium|High|Low|Info\b|Quick views|Workspace|Engagement|Dec 22/i);
    assert.ok(await page.evaluate(()=>document.querySelector(".pagination").getBoundingClientRect().bottom<=innerHeight));
    assert.ok(await page.$$eval(".stats .stat",cards=>cards.length===5 && cards.every(card=>
      card.querySelector(".trend").getBoundingClientRect().top >= card.querySelector("span").getBoundingClientRect().bottom)));
    await page.screenshot({path:".local/sample-ar.png"});
    await page.select("header [data-language]","en");
    assert.match(await page.$eval(".tablePanel",el=>el.innerText),/Unsupported operating system/);
    assert.deepEqual(errors,[]);
    console.log("PASS 3 exercises, 2 source records, bookmark, sort, columns, partial rows and laptop size");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
