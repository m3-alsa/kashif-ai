// Only generated clients, assignments and operations. No real sessions or server writes.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const id=n=>String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174",period=id(500),client=id(36);
const clients=Array.from({length:47},(_,i)=>({id:id(i+1),name:"Client "+(i+1),reference:"C"+i,active:true,version:1}));
const jobs=Array.from({length:41},(_,i)=>({id:id(100+i),client_id:client,period_id:period,name:"Review "+(i+1),
  reference:"E"+i,status:"draft",starts_at:"2025-01-01T00:00:00Z",ends_at:"2032-01-01T00:00:00Z",scope_id:null,version:1}));
const rows=Array.from({length:65},(_,i)=>({id:id(700+i),task_id:id(600),task_number:1,task_name:"Current task",
  position:i+1,sample:false,state:"draft",source:"csv",done:null,total:null,file:null,attempts:[]}));
const pageOf=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[];
    let denied=false;
    await page.setViewport({width:1366,height:850});
    page.setDefaultTimeout(12000);
    page.on("pageerror",error=>errors.push(error.message));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const path=new URL(r.url()).pathname;
      if(!path.startsWith("/api/v1/"))return r.continue();
      const route=path.slice(8);
      const data={
        "auth/session":{user:{id:id(900),role:"manager",display_name:"Manager"},period_id:period},
        clients:pageOf(clients),engagements:pageOf(jobs),["engagements/"+id(136)]:jobs[36],
        preferences:{theme:"dark",density:"comfortable",columns:["operation","task","state","next"],
          widths:[220,210,160,160],pinned:[],version:1},
        ["engagements/"+id(136)+"/workspace"]:{id:id(136),period_id:period,name:"Test",rows}
      };
      if(denied&&route.endsWith("/workspace"))
        return r.respond({status:403,contentType:"application/json",body:JSON.stringify({code:"forbidden"})});
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(data[route]??pageOf([]))});
    });
    const active=key=>'[data-record="'+key+'"][aria-current=page]';
    const wait=selector=>page.waitForSelector(selector,{visible:true});
    const click=s=>page.locator(s).click();
    await page.goto(base+"/engagements?client="+client);
    await wait(active(client));
    assert.equal((await page.$$(".caseList [data-page-size]")).length,2);
    await page.select(".caseList [data-page-size]","10");
    assert.ok(await page.$(active(client)));
    const jobsSize=(await page.$$(".caseList [data-page-size]"))[1];
    await jobsSize.select("50");
    await click('[data-record="'+id(136)+'"]');
    await wait(active(id(136)));
    assert.ok(await page.$(active(client)));
    assert.equal(new URL(page.url()).searchParams.get("case"),id(136));
    await page.goBack();
    await wait(active(client));
    await page.goto(base+"/workspace?case="+id(136)+"&period="+period);
    await wait(".wCard [data-page-size]");
    await page.select(".wCard [data-page-size]","10");
    await click('.wCard .tableWindow [aria-label="Next page"]');
    const row='[data-operation="'+id(710)+'"]';
    await wait(row);
    assert.equal((await page.$$("[data-operation]")).length,10);
    rows[10].task_name="Updated task";
    await page.evaluate(()=>window.dispatchEvent(new Event("live-operations")));
    await page.waitForFunction(selector=>document.querySelector(selector)?.innerText.includes("Updated task"),{},row);
    await click(row+" [data-pin]");
    await wait(row+'[aria-selected="true"]');
    denied=true;
    await page.evaluate(()=>window.dispatchEvent(new Event("live-revoked")));
    await page.waitForSelector("[data-operation]",{hidden:true});
    await wait("main [role=alert]");
    assert.deepEqual(errors,[]);
    console.log("T06: client and case deep links, selection, Back, live operation changes, pinning and revocation OK");
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
