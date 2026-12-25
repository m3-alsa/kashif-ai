// Isolated browser contracts. No client data or active login is used.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],proofs=[];
    let role="analyst";
    const cycle={id:"c1",title:"Account policy review",finding_id:"fa3120f1",number:1,version:1,state:"open",
      original_due:"2031-05-10T09:00:00Z",current_due:"2031-05-10T09:00:00Z"};
    const of=items=>({items,next_cursor:null,total:items.length});
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(!u.pathname.startsWith("/api/v1/"))return r.continue();
      const path=u.pathname.slice(8);
      const period=role==="manager"?role:"term-"+role;
      if(r.method()==="POST"){
        const data=JSON.parse(r.postData());
        if(!r.headers()["idempotency-key"]||r.headers()["x-period-id"]!==period)errors.push("invalid scope");
        if(r.headers()["x-expected-version"]!==String(cycle.version))errors.push("wrong version");
        if(path==="followups/c1/proofs"&&role==="analyst"){
          proofs.unshift({...data,id:"proof-"+cycle.version,version:1,outcome:"pending",complete:data.receipt_id==="complete",
            observed_at:"2031-03-03T00:00:00Z",source_period:"e1",filename:"Signed repair record.jsonl",sha256:"ab".repeat(32)});
          cycle.state="pending_review";
        }else if(path==="followups/c1/verifications"&&role==="reviewer"){
          if(data.proof_id!==proofs[0].id||data.receipt_id!==proofs[0].receipt_id||data.proof_version!==1)errors.push("bad proof");
          Object.assign(proofs[0],data);
          cycle.state=data.outcome==="verified"?"closed":"in_progress";
        }else if(path==="followups/c1/returns"&&role==="reviewer"){
          if(!data.accepted||data.new_occurrence_id!=="o2")errors.push("wrong occurrence");
          cycle.returned=true;
        }else errors.push(path);
        cycle.version++;
      }
      const routes={
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:role},"auth/csrf":{csrf_token:"test"},
        followups:of([{...cycle,period_id:period}]),"followups/c1":{...cycle,period_id:period,founding_occurrence_id:"a74f5e02",
          repair_sources:["partial","complete"].map((k,i)=>({complete:i===1,receipt_id:k,reference:"E-119",
            filename:"Repair "+k+".jsonl",number:i+1,engagement_id:"e1"})),
          return_sources:cycle.returned?[]:[{occurrence_id:"o2",engagement_id:"e2",period_id:"current",finding_id:"f2",reference:"E-121",batch:"August",observed_at:"2031-08-01T08:00:00Z"}]},
        "followups/c1/proofs":of(proofs)
      };
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[path]??of([]))});
    });
    const click=s=>page.locator(s).setTimeout(12000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:12000});
    const capture=async name=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&
        document.documentElement.scrollWidth<=innerWidth+1),"document overflow");
      if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d112-"+name+".png"});
    };
    const go=()=>page.goto(process.env.WEB_ORIGIN+"/followups");
    const tab=t=>click('.fuTabs a[href*="tab='+t+'"]');
    await page.setViewport({width:1280,height:720});
    for(const complete of [false,true]){
      role="analyst";await go();await tab("Proof");await wait("[name=source]");
      await page.select("[name=source]",complete?"complete":"partial");
      await page.type("[name=comparison]",complete?"The signed repair record covers all approved locations.":"Partial record for review.");
      await capture("submit");await click("[data-submit-proof]");await wait(".fu .rvEdit > .rvRow");
      assert.equal(proofs[0].receipt_id,complete?"complete":"partial");
      role="reviewer";await go();await tab("Proof");await wait("[name=outcome]");
      assert.equal(await page.$eval("option[value=verified]",el=>el.disabled),!complete);
      const decision=complete?"verified":"insufficient";
      await page.select("[name=outcome]",decision);
      if(complete)await click(".fuCheck input");
      await page.type("[name=reason]",complete?"Repair confirmed by signed record.":"Only one location covered.");
      await page.select(".appBar [data-language]","ar");
      assert.match(await page.$eval(".fu",el=>el.innerText),/المراجعة الفنية/);
      assert.equal(await page.$eval("[name=outcome]",el=>el.value),decision);
      await capture(complete?"approve-ar":"return-ar");
      await capture(complete?"approve":"return");
      await click("[data-verify-proof]");await wait("[data-verdict="+decision+"]");
      await page.select(".appBar [data-language]","en");
    }
    await page.setViewport({width:1536,height:864});await wait("[name=occurrence]");
    await page.select("[name=occurrence]","o2");await page.select("[name=decision]","yes");
    await page.type("[name=reason]","Matching location after the verified repair.");
    await capture("recurrence");await click("[data-return]");
    await page.waitForFunction(()=>document.querySelector(".fu")?.textContent.includes("New cycle opened"));
    await page.goBack();await wait(".fuTabs");
    role="manager";await go();await tab("Proof");await wait("[data-verdict=verified]");
    assert.equal(await page.$("[data-verify-proof],[data-submit-proof],[data-return]"),null);
    assert.deepEqual(errors,[]);
    console.log("D11.2 laptop repair evidence, incomplete record, independent verification and return OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
