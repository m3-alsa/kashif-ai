// Isolated synthetic pages. No real session or writes.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const id=n=>String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
const root="engagements/"+id(99),period=id(98);
const hosts=Array.from({length:10000},(_,i)=>({id:id(1000+i),display_name:"Device "+i,kind:"host",last_seen:null,version:1}));
const employees=Array.from({length:505},(_,i)=>({id:id(2000+i),display_name:"Office "+i,login:"user"+i,role:"analyst",is_active:true}));
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174";
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],sizes=[];
    await page.setViewport({width:1366,height:768});
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    let manager=false,auditReads=0,badAudit="";
    page.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const path=url.pathname.slice(8),size=Number(url.searchParams.get("limit")||30),start=Number(url.searchParams.get("cursor")||0);
      const rows=path===root+"/assets"?hosts:path==="accounts"?employees:path==="audit"?employees.map((row,i)=>({
        id:row.id,action:"Read "+i,result:"allowed",occurred_at:"2026-12-01T00:00:00Z"
      })):[];
      if(path==="audit"&&start&&badAudit==="duplicate")rows[start]=rows[0];
      if(rows.length)sizes.push(size);
      const data=path==="auth/session"?{user:{id:id(10),role:manager?"manager":"analyst",display_name:"Office"},period_id:id(90)}:
        path===root?{id:id(99),period_id:period,name:"Annual review",reference:"E1",client_name:"Office"}:
        {items:rows.slice(start,start+size),total:rows.length+(path==="audit"?badAudit==="decrease"?-start:auditReads++:0),next_cursor:start+size<rows.length?String(start+size):null,
          counts:{total:rows.length,analyst:rows.length,manager:0,reviewer:0}};
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
    });
    const chosen=id(10754),mark='[data-asset-row="'+chosen+'"][aria-pressed=true]';
    const now=performance.now();
    await page.goto(base+"/assets?case="+id(99)+"&period="+period+"&asset="+chosen+"&view=table");
    await page.waitForSelector(mark,{timeout:90000});
    const ms=Math.round(performance.now()-now),metrics=await page.metrics();
    assert.equal((await page.$$("[data-asset-row]")).length,25);
    assert.equal(sizes.length,100);
    console.log(JSON.stringify({total:hosts.length,rendered:25,requests:sizes.length,elapsedMs:ms,heapMiB:(metrics.JSHeapUsedSize/1048576).toFixed(1)}));
    if(process.env.BASELINE)return;
    assert.ok(await page.$(".atPager [data-page-size]"),"missing asset size selector");
    for(const size of [10,20,25,50,100,250]){
      await page.select(".atPager [data-page-size]",String(size));
      await page.waitForFunction(n=>document.querySelectorAll("[data-asset-row]").length===n,{},size);
      assert.ok(await page.$(mark));
    }
    await page.goBack();
    await page.waitForFunction(()=>document.querySelectorAll("[data-asset-row]").length===100);
    assert.ok(await page.$(mark));
    manager=true;
    await page.goto(base+"/accounts");
    await page.waitForSelector(".adminDesk [data-page-size]");
    await page.select(".adminDesk [data-page-size]","250");
    const count=n=>page.waitForFunction(n=>document.querySelectorAll(".adminDesk tbody tr").length===n,{},n);
    await count(250);
    const seen=()=>page.$$eval(".staffName small bdi",nodes=>nodes.map(el=>el.textContent));
    const logins=await seen();
    await page.click('.adminDesk button[aria-label="Next page"]');
    await page.waitForFunction(()=>document.querySelector(".staffName small bdi")?.textContent==="user250");
    logins.push(...await seen());
    await page.click('.adminDesk button[aria-label="Next page"]');
    await count(5);
    logins.push(...await seen());
    assert.deepEqual(logins,employees.map(item=>item.login));
    await page.goto(base+"/audit");
    await page.waitForSelector(".adminDesk [data-page-size]");
    await page.select(".adminDesk [data-page-size]","250");
    await page.waitForFunction(()=>document.querySelectorAll(".adminDesk tbody tr").length===250||document.querySelector(".adminDesk [role=alert]"));
    assert.equal((await page.$$(".adminDesk tbody tr")).length,250,"self-audited reads increased total");
    assert.ok(await page.$eval(".adminDesk [data-page-size]",el=>{
      const box=el.getBoundingClientRect();
      return box.top>=0&&box.bottom<=innerHeight&&box.left>=0&&box.right<=innerWidth;
    }));
    for(badAudit of ["duplicate","decrease"]){
      await page.reload();
      await page.waitForSelector(".adminDesk [data-page-size]");
      await page.select(".adminDesk [data-page-size]","250");
      await page.waitForSelector(".adminDesk [role=alert]");
      assert.equal((await page.$$(".adminDesk tbody tr")).length,0);
    }
    assert.ok(sizes.every(n=>n<=100&&n>0));
    assert.deepEqual(errors,[]);
    console.log("T06: selected asset survives six sizes and Back. Accounts 250 + 250 + 5 without gaps or duplicates.");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
