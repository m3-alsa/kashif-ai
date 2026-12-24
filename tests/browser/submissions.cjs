// Synthetic transport. No user drafts are sent or overwritten.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    let role="analyst",draft,submitted=false;
    page.on("pageerror",e=>errors.push(e.message));
    const path="engagements/one", start=process.env.WEB_ORIGIN+"/submissions?case=one&period=analyst";
    const of=items=>({items,total:items.length,next_cursor:null});
    const view={reviewer:"Dana Lee",scope:{limits:["Office"],exclusions:["Guest Wi-Fi"]},
      receipts:[{id:"f1",number:1,original_name:"office.jsonl",sha256:"a".repeat(64)}],
      assets:5,services:12,relations:2,findings:1,occurrences:1,tasks:[],operations:[],attempts:[]};
    const version={id:"v1",number:1,state:"submitted",sha256:"b".repeat(64),submitted_at:"2026-12-24T10:00:00Z"};
    const rows=Array.from({length:50},(_,i)=>({id:"r"+i,title:"Account policy "+(i+1),severity:"medium",verdict:"confirmed"}));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(!u.pathname.startsWith("/api/v1/"))return r.continue();
      const route=u.pathname.slice(8);
      const routes={
        "auth/session":{user:{role,display_name:"Office analyst"},period_id:role},
        "auth/csrf":{csrf_token:"test"},
        [path]:{id:"one",period_id:role,client_name:"Cedar Trading",name:"Annual review",reference:"E07"},
        [path+"/draft"]:draft,[path+"/findings"]:of(rows),
        [path+"/submissions"]:of(submitted?[version]:[]),
        [path+"/preview"]:{version:1,preview_id:"p",issues:[],selected:[rows[0]],overview:view,expires_at:"2026-12-24T10:10:00Z"},
        "submissions/v1":{submission:version,summary:"Verified evidence",gaps:[],blockers:[],overview:view},
        "submissions/v1/items":of([{item_id:"i",title:"Account policy 1",values:[{key:"verdict",value:"confirmed"}],
            evidence:[{field:"title",locator:"line 1",receipt_id:"f1",reading_id:"reading-1"}]}])
      };
      let data=routes[route]??of([]),status=200;
      if(route===path+"/draft"&&r.method()==="PUT"){
        draft={id:"d1",version:1,...JSON.parse(r.postData())};data=draft;
      }else if(route===path+"/draft"&&!draft){data={code:"not_found"};status=404;}
      if(route===path+"/submissions"&&r.method()==="POST"){submitted=true;data=version;}
      return r.respond({status,contentType:"application/json",body:JSON.stringify(data)});
    });
    const click=s=>page.locator(s).setTimeout(6500).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:6500});
    await page.setViewport({width:1280,height:720});
    await page.goto(start);
    await wait("[data-summary]");
    await page.type("[data-summary]","Verified evidence");
    await click("[data-include]");
    page.once("dialog",dialog=>dialog.dismiss());
    await click(".caseTabs a[href^='/findings']");
    await wait("[data-summary]");
    assert.equal(await page.$eval("[data-summary]",e=>e.value),"Verified evidence");
    await click("[data-save-draft]");
    await page.waitForSelector("[data-preview-draft]:enabled",{timeout:6500});
    await click("[data-preview-draft]");
    await wait("[data-submit-draft]");
    assert.deepEqual(draft.items,["r0"]);
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d091-preview.png"});
    await click("[data-submit-draft]");
    await wait("[data-frozen]");
    role="reviewer";
    await page.goto(start.replace("analyst","reviewer"));
    await wait("[data-frozen]");
    assert.equal(await page.$("[data-save-draft]"),null);
    for(const [width,height] of [[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 &&
        document.documentElement.scrollWidth<=innerWidth+1));
    }
    assert.deepEqual(errors,[]);
    console.log("D09.1 laptop guard, saved preview, submission and immutable reviewer view OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
