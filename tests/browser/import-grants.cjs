// Local browser, synthetic requests only. A fresh page per role keeps browser state isolated.
const assert=require("node:assert/strict");
const {createHash,randomUUID}=require("node:crypto");
const puppeteer=require("puppeteer");
const origin=process.env.WEB_ORIGIN;
const id=randomUUID(),period=randomUUID(),assignment=randomUUID();
const batch={id:randomUUID(),reference:"Field office",version:2,completeness:"complete",source:"Nmap"};
const grant={id:randomUUID(),period_id:assignment,display_name:"Dana",format:"nuclei-jsonl",
  expires_at:new Date(Date.now()+1800000).toISOString(),last_used_at:null,revoked_at:null};
const token="synthetic_"+randomUUID();
const xml="<nmaprun/>";
const receipt={id:randomUUID(),number:1,original_name:"office.xml",size_bytes:xml.length,media_type:"application/xml",
  sha256:createHash("sha256").update(xml).digest("hex"),batch_id:batch.id,received_at:"2026-12-02T12:00:00Z"};
const items=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    for(const role of ["manager","analyst","reviewer"]){
      const page=await browser.newPage();
      const errors=[],writes=[],grantCalls=[],grants=[],rows=[receipt];
      let lostKey;
      const wait=s=>page.waitForSelector(s,{visible:true,timeout:5000});
      const click=async s=>{await wait(s);await page.click(s);};
      await page.setViewport({width:1366,height:800});
      await page.setRequestInterception(true);
      page.on("dialog",d=>d.accept());
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",r=>{
        const url=new URL(r.url());
        if(!url.pathname.startsWith("/api/"))return r.continue();
        const path=url.pathname.slice(8);
        const send=data=>r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
        if(path.includes("import-grants"))grantCalls.push(path);
        if(r.method()==="POST"){
          writes.push(path);
          assert.equal(r.headers()["x-period-id"],period);
          assert.ok(r.headers()["idempotency-key"]);
          assert.equal(r.headers()["x-csrftoken"],"csrf");
          if(path==="batches/"+batch.id+"/import-grants"){
            assert.deepEqual(JSON.parse(r.postData()),{period_id:assignment,format:grant.format,minutes:30});
            if(grants.length){
              if(!lostKey){
                lostKey=r.headers()["idempotency-key"];
                return r.abort("failed");
              }
              assert.equal(r.headers()["idempotency-key"],lostKey);
              return send({id:grant.id,token:null});
            }
            grants.push(grant);
            return send({id:grant.id,token});
          }
          if(path==="import-grants/"+grant.id+"/revoke"){
            assert.deepEqual(JSON.parse(r.postData()),{});
            grant.revoked_at=new Date().toISOString();
            return send({id:grant.id});
          }
          if(path==="batches/"+batch.id+"/receipts"){
            assert.equal(r.headers()["x-expected-version"],"2");
            if(rows.length>1)return r.respond({status:409,contentType:"application/json",
              body:JSON.stringify({code:"version_conflict",message:"Stale batch."})});
            const second={...receipt,id:randomUUID(),number:2};
            rows.push(second);return send(second);
          }
          errors.push(path);
        }
        return send(({
          "auth/session":{user:{role,display_name:role},period_id:period},"auth/csrf":{csrf_token:"csrf"},
          ["engagements/"+id]:{id,period_id:period,name:"Case",client_name:"Example",status:"active"},
          ["engagements/"+id+"/batches"]:items([batch]),
          ["batches/"+batch.id+"/receipts"]:items(rows),
          ["batches/"+batch.id+"/import-grants"]:{analysts:[{period_id:assignment,display_name:"Dana"}],external:true,grants},
          ...Object.fromEntries(rows.map(row=>["receipts/"+row.id,row])),
        })[path]??items([]));
      });
      await page.goto(origin+"/files?case="+id+"&period="+period,{waitUntil:"networkidle2"});
      await wait("[data-selected]");
      if(role==="manager"){
        await click("[data-import-grants] summary");
        await wait("[data-grant-issue]");
        await page.select("[data-import-grants] [name=period_id]",assignment);
        await page.select("[data-import-grants] [name=format]",grant.format);
        await page.select("[data-import-grants] [name=minutes]","30");
        await click("[data-grant-issue]");
        await wait("[data-grant-token]");
        assert.equal(await page.$eval("[data-grant-token]",e=>e.value),token);
        assert.equal(await page.evaluate(key=>JSON.stringify([localStorage,sessionStorage]).includes(key),token),false);
        await click("[data-grant-hide]");
        await wait("[data-grant-revoke]");
        assert.equal(await page.$("[data-grant-token]"),null);
        assert.equal(await page.$("[data-grant-row] select"),null);
        await page.select("[data-import-grants] [name=period_id]",assignment);
        await page.select("[data-import-grants] [name=format]",grant.format);
        await page.select("[data-import-grants] [name=minutes]","30");
        await click("[data-grant-issue]");
        await wait("[data-import-grants] [role=alert]");
        assert.ok(await page.$("[data-import-grants] [name=format]:disabled"));
        await click("[data-grant-issue]");
        await wait("[data-grant-hide]");
        assert.equal(await page.$("[data-grant-token]"),null,"no secret on replay");
        await click("[data-grant-hide]");
        await page.select(".appBar [data-language]","ar");
        await page.setViewport({width:390,height:844});
        assert.match(await page.$eval("[data-import-grants]",el=>el.innerText),/تفويض/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await click("[data-grant-revoke]");
        await wait("[data-grant-revoked]");
        assert.equal(await page.$("[data-grant-revoke]"),null);
        assert.equal(writes.length,4);
      }else{
        assert.equal(await page.$("[data-import-grants]"),null);
        assert.deepEqual(grantCalls,[]);
      }
      if(role==="analyst"){
        for(const action of ["reuse","new","stale"]){
          await click("[data-upload]:enabled");
          await wait("dialog[open] input[type=file]");
          await page.$eval("dialog[open] input[type=file]",(input,data)=>{
            const files=new DataTransfer();
            files.items.add(new File([data],"renamed.xml",{type:"application/xml"}));
            input.files=files.files;input.dispatchEvent(new Event("change",{bubbles:true}));
          },xml);
          await click("dialog[open] button[type=submit]");
          await wait("[data-duplicate-reuse]");
          assert.equal(writes.length,action==="stale"?1:0);
          if(action==="stale"){
            await click("[data-duplicate-new]");
            await wait("dialog[open] form > [role=alert]");
            assert.equal(rows.length,2);
            break;
          }
          await click("[data-duplicate-"+action+"]");
          await page.waitForFunction(()=>!document.querySelector("dialog[open]"));
          await wait('[data-selected="'+(action==="reuse"?1:2)+'"]');
        }
        assert.equal(writes.length,2);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log("PASS scoped import grants, one-time display, revoke, mobile RTL, role boundaries and duplicate choices");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
