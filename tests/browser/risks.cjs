// Isolated browser contracts. No client data or active login is used.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],risks=[],history=[];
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
        if(path==="followups/c1/risks"&&role==="analyst"){
          risks.push({...data,id:"r1",version:1,state:"pending",effective:"pending"});
        }else if(path==="followups/c1/due-changes"&&role==="manager"){
          history.push({...data,kind:"due",reference_id:"d1",action:"reviseDue",previous_due:cycle.current_due,occurred_at:new Date().toISOString()});
          cycle.current_due=data.revised_due;cycle.version++;
        }else if(path==="risks/r1/decision"&&role==="manager"){
          if(data.proof_ref!=="p1"||data.authorization_id!=="g1")errors.push("missing basis");
          Object.assign(risks[0],{state:data.state,effective:"scheduled",decision_reason:data.reason,version:2});
        }else errors.push(path);
      }
      const routes={
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:role},"auth/csrf":{csrf_token:"test"},
        followups:of([{...cycle,period_id:period}]),"followups/c1":{...cycle,period_id:period,
          risk_grants:[{id:"g1",contract_ref:"BOARD-017",ends_at:"2032-01-01T00:00:00Z"}],
          proofs:[{id:"p1",number:37,original_name:"Signed approval.pdf"}]},
        "followups/c1/risks":of(risks),"followups/c1/history":of(history)
      };
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[path]??of([]))});
    });
    const click=s=>page.locator(s).setTimeout(12000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:12000});
    const fill=async(s,value)=>page.$eval(s,(el,v)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,v);
      el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
    },value);
    const capture=async name=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&
        document.documentElement.scrollWidth<=innerWidth+1),"document overflow");
      if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d111-"+name+".png"});
    };
    const go=()=>page.goto(process.env.WEB_ORIGIN+"/followups");
    const tab=t=>click('.fuTabs a[href*="tab='+t+'"]');
    await page.setViewport({width:1280,height:720});
    await go();await tab("Risk");await wait("[name=start]");
    await fill("[name=start]","2031-06-01T10:00");await fill("[name=end]","2031-07-01T12:00");
    await page.type("[name=reason]","Awaiting the next maintenance window.");
    await page.select(".appBar [data-language]","ar");
    await capture("request-ar");
    assert.match(await page.$eval(".fu",el=>el.innerText),/طلب استثناء/);
    assert.doesNotMatch(await page.$eval(".fuTabs",el=>el.innerText),/[a-z]/i);
    assert.equal(await page.$eval("[name=reason]",el=>el.value),"Awaiting the next maintenance window.");
    await page.select(".appBar [data-language]","en");
    await capture("request");await click("[data-request-risk]");await wait("[data-risk=pending]");
    assert.equal(await page.$("[data-decision]"),null);
    role="manager";await go();await tab("Deadline");await wait("[name=due]");
    await fill("[name=due]","2031-05-17T09:00");await page.type("[name=reason]","Agreed one-week extension");
    await click("[data-revise-due]");
    await page.waitForFunction(()=>document.querySelector(".fuDates")?.textContent.includes("17/05/2031"));
    await tab("History");await wait(".fuEntry");await capture("history");
    await page.goBack();await wait("[name=due]");
    await tab("Risk");await wait("[name=state]");
    await page.select("[name=state]","accepted");await wait("[name=proof_ref]");
    await page.select("[name=authorization_id]","g1");await page.select("[name=proof_ref]","p1");
    await click(".fuCheck input");await page.type("[name=reason]","Approval confirmed by client.");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".fu",el=>el.innerText),/موافقة العميل/);
    await capture("decision-ar");
    await capture("decision");await click("[data-decision]");await wait("[data-risk=scheduled]");
    assert.equal(risks[0].state,"accepted");
    await page.setViewport({width:1536,height:864});
    role="reviewer";await go();await tab("Risk");await wait("[data-risk=scheduled]");
    assert.equal(await page.$("[data-decision],[data-request-risk]"),null);await capture("readonly");
    assert.deepEqual(errors,[]);
    console.log("D11.1 laptop ownership, history, decision, navigation and read-only review OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
