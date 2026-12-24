// Laptop-only interaction checks. HTTP fixtures cannot write to the development database.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const id = n => String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
const period=id(98), root="engagements/"+id(99);
const levels=["high","medium","critical","low","info","unknown"];
const titles=["Certificate review","Access policy variance","Unsupported software","Cookie policy review","Version disclosure","Missing classification"];
const items=Array.from({length:58},(_,i)=>({id:id(i+1),title:titles[i%6]+" · "+(i+1),
  severity:levels[i%6],verdict:i%4===0?"confirmed":"pending",asset_id:id(402+i),priority:null}));
const batches=[0,1].map(i=>({id:id(201+i),source:"Office",reference:"Office review",
  observed_at:"2026-11-0"+(i+1)+"T10:00:00Z",version:2,completeness:"complete"}));
const pageOf=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    let writes=0;
    page.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const path=url.pathname.slice(8);
      const sources=[1,2].flatMap(n=>["info.severity","matched-at","template-id"].map(field=>({
        field,locator:"line "+n+" / "+field,receipt_id:id(300+n),observation_id:id(400+n),
        reading_id:id(500+n),batch_id:id(201),job_id:id(600+n),attempt_number:null
      })));
      const windowId=url.searchParams.get("batch_id");
      const visible=windowId===id(201)?items.slice(0,2):windowId===id(202)?
        [{...items[0],severity:"medium"},items[2]]:
        items.filter(x=>!url.searchParams.get("severity")||x.severity===url.searchParams.get("severity"));
      const body={
        "auth/session":{user:{role:"analyst",display_name:"Case analyst"},period_id:id(90)},
        "auth/csrf":{csrf_token:"fixture"},
        [root]:{id:id(99),name:"Annual review",reference:"ENG-01",client_name:"Cedar Trading",period_id:period},
        [root+"/batches"]:pageOf(batches),
        [root+"/findings"]:pageOf(visible),
        [root+"/summary"]:{rows:visible.length===58?89:visible.length,unique_findings:visible.length,
          confirmed:visible.filter(row=>row.verdict==="confirmed").length,partial:true},
      };
      let data=body[path]||pageOf([]);
      if(path.endsWith("/occurrences"))data=pageOf([{id:id(421),batch_id:id(201),observed_at:batches[0].observed_at,sources}]);
      else if(path.startsWith("findings/"))data=items.find(row=>row.id===path.split("/")[1]);
      if(path.startsWith("observations/"))data={id:path.split("/")[1],kind:"result",ordinal:1,locator:"line 1",
        normalized:[{key:"info.severity",value:"high"}],field_sources:[{key:"info.severity",value:"line 1 / info.severity"}]};
      if(path.endsWith("/comparisons")){
        writes++;
        data={scope:"full",persistent:[id(1)],added:[id(3)],absent:[id(2)],rationale:"Absence requires verification."};
      }
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
    });
    const start=(process.env.WEB_ORIGIN||"http://127.0.0.1:4174")+"/findings?case="+id(99)+"&period="+period;
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:6000});
    const click=s=>page.locator(s).setTimeout(5500).click();
    async function fits(){
      const bounds=await page.evaluate(()=>[document.documentElement.scrollHeight-innerHeight,document.documentElement.scrollWidth-innerWidth]);
      assert.ok(bounds.every(n=>n<=1),"page overflow "+bounds);
    }
    for(const [width,height] of [[1366,768],[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      await page.goto(start);
      await wait("[data-finding]");
      await click("[data-finding]");
      await wait("[data-source]");
      await fits();
      assert.equal((await page.$$("[data-source]")).length,6);
      if(process.env.CAPTURE_FINDINGS&&width===1366)await page.screenshot({path:".local/d072-list.png"});
      await click("[data-source]");
      await wait("[data-origin]");
      await fits();
      await page.goBack();
      await wait("[data-source]");
      await click("[data-level=critical]");
      await page.waitForFunction(()=>document.querySelectorAll("[data-finding]").length===10, {timeout:5000});
      await click("[data-compare]");
      await wait("[data-baseline]");
      await page.select("[data-baseline]",id(201));
      await page.select("[data-candidate]",id(202));
      await click("[data-run]");
      await wait("[data-diff]");
      await wait(".frPair button:not(:disabled)");
      assert.equal((await page.$$(".frPair button:disabled")).length,2);
      assert.deepEqual(await page.$$eval(".frPair .frBadge",nodes=>nodes.map(n=>n.textContent)),
        ["high","medium","critical","medium"]);
      await fits();
      if(process.env.CAPTURE_FINDINGS&&width===1366)await page.screenshot({path:".local/d072-compare.png"});
      await click(".frPair button");
      await wait("[data-source]");
      assert.equal(new URL(page.url()).searchParams.get("batch_id"),id(201));
      await page.goBack();
      await wait("[data-diff]");
      await page.goBack();
      await wait("[data-level=critical][aria-pressed=true]");
    }
    assert.equal(writes,3);
    assert.deepEqual(errors,[]);
    console.log("D07.2 laptop layouts, current citations, compare and native Back OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
