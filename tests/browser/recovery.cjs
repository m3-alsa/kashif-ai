/** Laptop-only request contract. No real credentials, customer files or restore calls. */
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const ref=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const pageOf=items=>({items,total:items.length,next_cursor:null});
const bundle=(i,day)=>({id:ref(i),source:"rediscovered",version:3,format_version:2,
  cutoff_at:"2026-12-"+day+"T12:00:00Z",manifest_ref:ref(10+i),manifest_digest:"a".repeat(64),size_bytes:4096});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    await page.setViewport({width:1366,height:768});
    const requests=[],errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const prior=bundle(1,12),latest=bundle(2,16);
    const attempts=[{id:ref(7),state:"verified",bundle_id:latest.id}];
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const {pathname}=new URL(r.url());
      if(!pathname.startsWith("/api/v1/"))return r.continue();
      const path=pathname.slice(8);
      const reply=data=>r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
      if(r.method()!=="GET"){
        requests.push({path,method:r.method(),headers:r.headers(),body:JSON.parse(r.postData())});
        attempts.push({id:ref(8),state:"blocked",bundle_id:prior.id});
        return reply({restore_id:ref(8),state:"queued",job_id:ref(12)});
      }
      const routes={
        "auth/session":{user:{role:"manager",display_name:"Office manager"},period_id:ref(6)},
        "auth/csrf":{csrf_token:"synthetic"},
        "storage/locations":pageOf([{purpose:"backup",id:ref(3),available:true},
          {purpose:"isolated_restore",id:ref(4),label:"Offline lab",available:true}]),
        "storage/cleanup-preview":{protected_bytes:8192,eligible_bytes:0},
        "bundles":pageOf([prior,latest]),"restores":pageOf(attempts),
        ["restores/"+ref(8)+"/checks"]:pageOf([{id:ref(9),kind:"publications",outcome:"blocked",
          source_ref:latest.manifest_ref,covered_until:latest.cutoff_at,reason:"A newer revision exists."}])
      };
      return reply(routes[path]??pageOf([]));
    });
    await page.goto(process.env.WEB_ORIGIN+"/storage?tab=Backups");
    await page.waitForSelector(".archiveDesk textarea[name=reason]",{timeout:5000});
    assert.equal(await page.$(".archiveDesk form input[type=checkbox]"),null,"creating a backup must not request removal consent");
    assert.match(await page.$eval(".archiveDesk form",e=>e.innerText),/encrypted/);
    await page.goto(process.env.WEB_ORIGIN+"/storage?tab=Retention");
    await page.waitForSelector(".archiveDesk form input[type=checkbox]:required",{timeout:5000});
    assert.ok(await page.$(".archiveDesk form button.rvPrimary:disabled"));
    await page.goto(process.env.WEB_ORIGIN+"/storage?tab=Recovery");
    const click=s=>page.locator(s).setTimeout(5000).click();
    await page.waitForSelector("select[name=comparison]",{timeout:5000});
    await page.select("select[name=comparison]",latest.id);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".archiveDesk button.rvPrimary",e=>e.textContent),/استعادة/);
    assert.equal(await page.$eval("select[name=comparison]",e=>e.value),latest.id);
    assert.equal(requests.length,0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.select(".appBar [data-language]","en");
    await click(".archiveDesk input[type=checkbox]");
    await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname.endsWith("/restores")&&r.request().method()==="GET",{timeout:5000}),
      click(".archiveDesk button.rvPrimary")]);
    assert.equal(requests.length,1);
    const [sent]=requests;
    assert.equal(sent.method,"POST");
    assert.equal(sent.path,"bundles/"+prior.id+"/restores");
    assert.equal(sent.headers["x-expected-version"],"3");
    assert.equal(sent.headers["x-period-id"],ref(6));
    assert.ok(sent.headers["idempotency-key"]);
    assert.equal(sent.body.isolated_target_ref,ref(4));
    assert.equal(sent.body.comparison_id,latest.id);
    await page.waitForFunction(()=>document.body.textContent.includes("A newer revision exists."),{timeout:4000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    assert.ok(await page.$eval(".archiveDesk button.rvPrimary",button=>
      button.getBoundingClientRect().bottom<=button.closest(".rvScroll").getBoundingClientRect().bottom),
      "Restore action clipped after an attempt");
    await page.screenshot({path:".local/recovery-review.png"});
    assert.deepEqual(errors,[]);
    console.log("PASS manager restore via POST with version, correct attempt and discrepancy");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
