// Desktop-only isolated transport. No real assignment or receipt can be written.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],receipts=[],history=[];
    let role="manager",closed=false,cycle=null;
    const report={id:"r1",reference:"KAI-2026-017",current_id:"v1",version:5};
    const edition={id:"v1",revision:1,sha256:"da7e95bc".repeat(8),issued_at:"2026-05-10T10:00:00Z"};
    const pdf=process.env.PDF_ONLY?await require("./report-pdf.cjs")(page,edition,()=>role):null;
    const need={confirmed_at:"2026-05-10T09:00:00Z",finding_id:"f31",title:"Account policy review",severity:"high",occurrence_id:"o1",scope_key:"one",version:3};
    const grant={id:"g1",contract_ref:"BOARD-010",recipient_ref:"Office director",revision:3,ends_at:"2027-01-01T00:00:00Z"};
    const people=[{id:"staff",display_name:"Chris Morgan",login:"chris",role:"analyst",is_active:true},
      {id:"ref",display_name:"Alex Lee",login:"alex",role:"reviewer",is_active:true}];
    const of=items=>({items,next_cursor:null,total:items.length});
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(!u.pathname.startsWith("/api/v1/"))return r.continue();
      const path=u.pathname.slice(8);
      if(pdf&&path==="reports/r1/pdf")return pdf.respond(r,u);
      if(r.method()==="POST"){
        const data=JSON.parse(r.postData());
        if(!r.headers()["idempotency-key"]||role!=="manager")errors.push("invalid mutation");
        if(path==="reports/r1/deliveries"){
          if(data.sha256!==edition.sha256||data.recipient_ref!==grant.recipient_ref)errors.push("wrong receipt");
          receipts.push({...data,id:"receipt"});
        }else if(path==="findings/f31/followups"){
          need.cycle_id="c1";
          cycle={id:"c1",title:need.title,finding_id:"f31",number:1,version:1,state:"open",
            original_due:data.due,current_due:data.due};
        }else if(path==="followups/c1/assignments"){
          history.push({...data,id:data.role,starts_at:"2026-06-01T06:00:00Z"});
          cycle.version++;need[data.role+"_assigned"]=cycle[data.role+"_assigned"]=true;
        }else if(path==="engagements/one/close"){
          if(history.length!==2||receipts.length!==1)errors.push("premature closure");
          closed=true;
        }else errors.push(path);
      }
      const issues=[];
      if(!receipts.length)issues.push({code:"delivery",message:"Record receipt of the current edition."});
      if(history.length!==2)issues.push({code:"assignments",message:"Assign both roles for every open confirmed finding."});
      const routes={
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:role},"auth/csrf":{csrf_token:"test"},
        "engagements/one":{id:"one",period_id:role,status:closed?"closed":"active",client_id:"office",
          client_name:"Cedar Trading",reference:"E07",name:"Finance assessment"},
        "engagements/one/reports":of([report]),"reports/r1/versions":of([edition]),
        "reports/r1/deliveries":of(receipts),"reports/r1/delivery-preview":{report_version_id:"v1",sha256:edition.sha256,grants:[grant]},
        "engagements/one/readiness":{version:4,required:[need],closure_issues:issues,missing_followups:history.length===2?[]:["f31"]},
        accounts:of(people),"followups/c1/assignments":of(history),
        followups:of(cycle?[{...cycle,period_id:role}]:[]),"followups/c1":cycle
      };
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[path]??of([]))});
    });
    const click=s=>page.locator(s).setTimeout(12000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:12000});
    const fill=async(s,value)=>page.$eval(s,(el,v)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,v);
      el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
    },value);
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&
      document.documentElement.scrollWidth<=innerWidth+1),"document overflow");
    const capture=async name=>{await fits();if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d103-"+name+".png"});};
    const go=()=>page.goto(process.env.WEB_ORIGIN+"/reports?case=one&period="+role);
    await page.setViewport({width:1280,height:720});
    if(pdf)await pdf.test({go,wait,click,role:name=>role=name});
    await go();await click("[data-handover]");await wait("#hvReceipt");
    if(pdf){
      await click("[data-include-pdf]");
      await wait("[data-pdf-error]");
      assert.ok(await page.$("[data-submit-receipt]:disabled"));
      await click("[data-include-pdf]");
      pdf.allow();
      await click("[data-include-pdf]");
      await wait("[data-receipt-pdf]");
      assert.equal(await page.$eval("[data-receipt-pdf]",el=>el.textContent),pdf.sha256);
    }
    await page.type("[name=receipt]","ACK-002");
    for(const [i,n] of ["requested","available","received"].entries())await fill("[name="+n+"]","2026-06-01T10:1"+i);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".hv",el=>el.innerText),/تسجيل التسليم/);
    assert.equal(await page.$eval("[name=receipt]",el=>el.value),"ACK-002");
    assert.equal(await page.$eval(".hv nav a[href*='stage=assign'] span",el=>getComputedStyle(el).direction),"ltr");
    await capture("receipt-ar");
    await page.select(".appBar [data-language]","en");
    await capture("receipt");
    await click("[data-submit-receipt]");await wait("[data-receipt]");
    assert.equal(receipts[0].pdf_sha256,pdf?.sha256);
    if(pdf){
      assert.equal(await page.$eval("[data-receipt] [data-pdf-digest]",el=>el.textContent),pdf.sha256);
      assert.deepEqual(errors,[]);
      console.log("P06 verified print preview, denied/stale/mismatch, role scope and optional PDF receipt OK");
      return;
    }
    await click('a[href*="stage=close"]');await wait("[data-close-engagement]:disabled");
    await click('a[href*="stage=assign"]');await wait("[name=due]");
    await fill("[name=due]","2027-02-10T10:12");
    await page.type("[name=manual_reason]","Customer schedule");
    await click("[data-open-cycle]");
    for(const value of ["owner:staff","reviewer:ref"]){
      await wait("[name=member]");
      await page.select("[name=member]",value);
      await page.type("[name=reason]","Designated by client");
      await click("[data-assign-cycle]");
      await page.waitForFunction(n=>document.querySelector(".hv")?.textContent.includes("Assignment history · "+n),
        {timeout:10000},value.startsWith("owner")?1:2);
    }
    await capture("staff");
    await click('a[href*="stage=close"]');await wait("[data-close-engagement]:enabled");
    await page.type("textarea[name=reason]","Receipt and assignment confirmed.");
    await click("[data-close-engagement]");
    await page.waitForFunction(()=>document.querySelector(".hv")?.textContent.includes("Assessment closed"),{timeout:10000});
    assert.equal(receipts.length,1);assert.ok(closed);await fits();
    await page.setViewport({width:1536,height:864});
    for(role of ["analyst","reviewer"]){
      await go();await wait("[data-report-status]");assert.equal(await page.$("[data-handover]"),null);
      await click('a[href="/followups"]');await wait(".fu nav a");await fits();
      assert.equal(await page.$("[data-assign-cycle]"),null);
    }
    assert.deepEqual(errors,[]);
    console.log("D10.3 laptop receipt, blocked closure, assignments, archive and separate follow-ups OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
