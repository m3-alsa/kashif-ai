// Synthetic read-only UI contract. No application, Docker or target is contacted.
const assert = require("node:assert/strict");
const bundle = require("./static-bundle.cjs");
const path = require("node:path");
const puppeteer = require("puppeteer");
const root = path.resolve(process.argv[2] || "apps/web/dist");
const id = n => "00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const digest = "ad".repeat(32);
const stamp = "2026-12-29T10:30:00Z";
const list = items => ({items, total:items.length, next_cursor:null});
const base = "http://127.0.0.1:4174";
async function run(){
  const browser = await puppeteer.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try {
    for(const role of ["manager","analyst","reviewer"]) {
      const page = await browser.newPage();
      const errors=[],writes=[];
      let denied=false;
      page.on("pageerror", e=>errors.push(e.message));
      await page.setRequestInterception(true);
      page.on("request", req=>{
        const u = new URL(req.url()), p=u.pathname;
        if(u.origin!==base) return req.abort();
        if(req.method()!=="GET"){writes.push(p);return req.abort();}
        if(p.startsWith("/api/v1/")){
          const routes={
            "auth/session":{period_id:id(1), user:{role,id:id(2),display_name:"QA",login:"QA"}},
            "engagements":list([{id:id(3),period_id:id(4),name:"Office",reference:"E1",status:"active",scope_id:id(5)}]),
            ["engagements/"+id(3)+"/scope"]:{revision:2,limits:["Office"],exclusions:["Finance"]},
            ["engagements/"+id(3)+"/batches"]:list([{id:id(6),reference:"B1",source:"Inventory",completeness:"partial"}]),
            ["engagements/"+id(3)+"/findings"]:list([{id:id(9),title:"Office review",severity:"high",asset_name:"Office",verdict:"pending",source:"inventory"}]),
            ["engagements/"+id(3)+"/reports"]:list([{id:id(10),reference:"QA-REPORT",current_id:null}]),
            ["batches/"+id(6)+"/receipts"]:list([{id:id(7),batch_id:id(6),number:7,original_name:"inventory.xml",received_at:stamp,size_bytes:180,sha256:digest}]),
            ["receipts/"+id(7)+"/readings"]:list([{id:id(8),state:"complete",applied:false,started_at:stamp,ended_at:stamp,count:2,issues:[],reader_release:"reader-QA"}]),
          };
          const key=p.slice(8);
          if(denied && key==="engagements")return req.respond({status:403,contentType:"application/json",body:'{"code":"denied"}'});
          if(/^(engagements|batches|receipts)\//.test(key)&&req.headers()["x-period-id"]!==id(4)) errors.push("missing period");
          if(/execution|launch|^scans/.test(key))errors.push(key);
          return req.respond({contentType:"application/json",body:JSON.stringify(routes[key]??list([]))});
        }
        return bundle(req,root,"/scan-tools");
      });
      for(const language of ["ar","en"]){
        await page.setViewport({width:1400,height:900});
        const capture=async name=>{
          await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
          if(process.env.KASHIF_UI_SHOTS)await page.screenshot({path:path.join(process.env.KASHIF_UI_SHOTS,name+"-"+language+".png"),fullPage:true});
          await page.setViewport({width:390,height:900});
          await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1,{timeout:2500})
            .catch(async()=>assert.fail("mobile overflow "+name+" "+await page.evaluate(()=>Array.from(document.querySelectorAll(".scanTools *")).filter(e=>e.getBoundingClientRect().right>innerWidth||e.getBoundingClientRect().left<0).slice(0,4).map(e=>e.tagName+e.className))));
          await page.setViewport({width:1400,height:900});
        };
        await page.evaluateOnNewDocument((language)=>{
          localStorage.setItem("kashif.language",language);
          localStorage.setItem("kashif.theme.v1",language==="ar"?"dark":"light");
        },language);
        await page.goto(base+"/scan-tools");
        const wait = selector=>page.waitForSelector(selector,{timeout:6500,visible:true});
        await wait('[data-scan-tools="'+role+'"]');
        const forbidden=role==="manager"?"request":"profiles";
        assert.equal(await page.$('[data-view="'+forbidden+'"]'),null);
        assert.equal(await page.$eval("html",el=>el.dir),language==="ar"?"rtl":"ltr");
        const click=async sel=>{await wait(sel);await page.click(sel);};
        if(role==="manager"){
          await wait("[data-profile-sheet]");
          await capture("profiles");
          await click("[data-format=json]");
          assert.ok(await page.$eval("pre[data-spec]",e=>JSON.parse(e.textContent).execution===false));
          await click('[data-tool="nuclei"]');
          await click('[data-panel="templates"]');
          await click('[data-view="engines"]');
          await wait("[data-engines]");
        }else{
          await page.waitForSelector('[data-case-choice] option[value="'+id(3)+'"]',{timeout:6500});
          await page.select("[data-case-choice]", id(3));
          if(role==="analyst"){
            await wait("[data-scope-summary]");
            await capture("request");
            assert.equal(await page.$eval("[data-launch]",el=>el.disabled),true);
            await click('[data-view="jobs"]');
            await wait("[data-job-table]");
          }else{
            assert.equal(await page.$("[data-launch]"),null);
            await wait("[data-review-table] a");
            await capture("findings");
            await page.type('.scanTools input[type=search]',"absent");
            assert.equal(await page.$("[data-review-table] a"),null);
            await page.focus('.scanTools input[type=search]');
            await page.keyboard.press("Escape");
            await wait("[data-review-table] a");
            assert.match(await page.$eval("[data-review-table]",el=>el.innerText),/Office review/);
            await click('[data-view="reports"]');
            await wait('[data-report-sheet] a[href^="/reports?"]');
            await capture("reports");
            assert.ok(await page.$eval(".scanPaper h2",e=>Number(getComputedStyle(e).color.match(/\d+/)[0])<100),"light paper needs dark headings");
            await click(".scanCheck input");
            assert.equal((await page.$$(".scanPaper h3")).length,2);
            assert.match(await page.$eval("[data-report-sheet]",el=>el.innerText),/QA-REPORT/);
            await click('[data-view="source"]');
          }
          await wait("[data-evidence-digest]");
          assert.equal(await page.$eval("[data-evidence-digest]",el=>el.textContent),digest);
          await page.waitForFunction(()=>document.body.innerText.includes("reader-QA"));
          assert.ok(await page.$('a[href^="/files?"][href*="receipt="]'));
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+role);
        await capture(role);
        if(role!=="manager"){
          denied=true;
          if(language==="ar")await page.evaluate(()=>window.dispatchEvent(new Event("live-revoked")));
          else await click("[data-refresh-tools]");
          await wait("[data-tools-error]");
          assert.equal(await page.$("[data-evidence-digest]"),null);
          denied=false;
        }
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(writes,[]);
      console.log(role,"Arabic and English, mobile and desktop OK");
      await page.close();
    }
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
