// The manager edits a synthetic CSV definition. Never submit a file or call a real API.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const base = process.env.WEB_ORIGIN || "http://127.0.0.1:4174";
const id = "00000000-0000-4000-8000-000000000045";
const list = items => ({items,total:items.length,next_cursor:null});

async function run() {
  const browser = await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.setRequestInterception(true);
    const reader = {id,code:"inventory",source:"csv",active:true,name:"Office",version:1,
      health:{stale:true,readiness:"unknown"}};
    let draft;
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",req=>{
      const url = new URL(req.url());
      if (!url.pathname.startsWith("/api/")) return req.continue();
      const path = url.pathname.slice(8);
      const versions = "readers/"+id+"/versions";
      const data = {
        "auth/session":{user:{role:"manager",display_name:"Manager"},period_id:id},
        "auth/csrf":{csrf_token:"test"},readers:list([reader]),
        [versions]:list(draft?[draft]:[]),["profiles/"+id]:draft,
      };
      if (path===versions && req.method()==="POST") {
        draft = {...JSON.parse(req.postData()),profile_id:id,id,revision:1,version:1,state:"draft"};
        data[path] = draft;
      }
      return req.respond({status:200,contentType:"application/json",body:JSON.stringify(data[path]||list([]))});
    });
    await page.goto(base+"/integrations/csv?reader="+id+"&view=new");
    await page.waitForSelector("[data-profile-editor]");
    const toggle = "[data-custom-columns]";
    assert.ok(await page.$(toggle),"CSV drafts need a column mapping control");
    await page.click(toggle);
    const input = key=>'input[name="'+key+'_column"]';
    const set = async (key,value)=>{
      await page.click(input(key),{clickCount:3});
      await page.keyboard.press("Backspace");
      await page.keyboard.sendCharacter(value);
    };
    await set("address","Device IP");
    await set("status","device ip");
    assert.equal(await page.$eval("[data-save-profile]",el=>el.disabled),true);
    await set("status","حالة الجهاز");
    const sample="[data-csv-example]";
    assert.ok(await page.$(sample),"Manager needs a local mapping preview");
    await page.click(sample);
    await page.keyboard.sendCharacter("Owner;حالة الجهاز;Device IP\nprivate;UP;192.0.2.17\nx;bad;192.0.2.18");
    await page.waitForSelector("[data-example-row=invalid]");
    const preview=await page.$eval("[data-csv-results]",node=>node.innerText);
    assert.match(preview,/up/i);
    assert.ok(!preview.includes("private")&&!preview.includes("192.0.2.17"));
    assert.equal(await page.$$eval("[data-example-row=valid]",rows=>rows.length),1);
    await page.select("[data-pick-column=address_column]","Owner");
    assert.equal(await page.$(input("address")),null,"Show one control per field with a usable header");
    assert.match(await page.$eval(".samplePreview code",node=>node.textContent),/^Owner,/);
    await page.select("[data-pick-column=address_column]","Device IP");
    await page.click("[data-clear-example]");
    assert.equal(await page.$("[data-csv-results]"),null);
    assert.equal(await page.$eval(input("address"),node=>node.value),"Device IP");
    await page.click(sample);
    await page.keyboard.sendCharacter("Owner;حالة الجهاز;Device IP\nprivate;UP;192.0.2.17");
    await page.select(".appBar [data-language]","ar");
    await page.waitForSelector("html[lang=ar]");
    assert.match(await page.$eval(".samplePreview code",el=>el.textContent),/Device IP,حالة الجهاز/);
    for (const width of [390,1366]) {
      await page.setViewport({width,height:900});
      const panel=await page.$(".inventoryColumns");
      await panel.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),"CSV layout overflow at "+width);
      assert.ok(await page.evaluate(()=>document.querySelector("[data-csv-results]").getBoundingClientRect().bottom
        <=document.querySelector(".rSave").getBoundingClientRect().top),"Preview must scroll clear of the save bar");
      if(process.env.CAPTURE_COLUMNS==="1")await panel.screenshot({path:".local/reader-columns-"+width+".png"});
    }
    await page.click("[data-save-profile]");
    await page.waitForSelector("[data-profile-state=draft]");
    assert.equal(draft.defaults.find(p=>p.key==="address_column").value,"Device IP");
    assert.ok(!JSON.stringify(draft).includes("private")&&!JSON.stringify(draft).includes("192.0.2.17"));
    assert.deepEqual(draft.allowed_changes,["delimiter"]);
    await page.click("[data-edit-profile]");
    await page.waitForSelector(input("status"));
    assert.equal(await page.$eval(input("status"),el=>el.value),"حالة الجهاز");
    await page.click(toggle);
    assert.equal(await page.$eval(".samplePreview code",el=>el.textContent),"address,status");
    assert.deepEqual(errors,[]);
    console.log("CSV field mapping, ambiguity, Arabic readback and strict fallback OK");
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
