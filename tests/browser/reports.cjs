// Laptop-only transport fixture. Never edit or issue a customer report.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");

async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    let role="reviewer",editor={version:1,working_text:null,recommendations:[]},issued=false;
    const start=()=>process.env.WEB_ORIGIN+"/reports?case=one&period="+role;
    const of=items=>({items,total:items.length,next_cursor:null});
    const report={id:"r1",reference:"KAI-2026-017",decision_id:"d1",snapshot_id:"s1",version:1};
    const version={id:"v1",snapshot_id:"s1",number:2,state:"accepted",sha256:"d".repeat(64)};
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(!u.pathname.startsWith("/api/v1/"))return r.continue();
      const path=u.pathname.slice(8);
      if(path==="reports/r1/file"){
        if(u.searchParams.get("version_id")!=="edition"||r.headers()["x-period-id"]!==role)errors.push("download scope");
        return r.respond({status:200,contentType:"application/octet-stream",body:"tampered bytes"});
      }
      if(path==="reports/r1/editor"&&r.method()==="PUT")editor={version:editor.version+1,...JSON.parse(r.postData())};
      if(path==="reports/r1/issue")issued=true;
      if(role!=="reviewer"&&path==="reports/r1/editor")errors.push("editor leak");
      const routes={
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:role},"auth/csrf":{csrf_token:"test"},
        "engagements/one":{id:"one",period_id:role,client_name:"Cedar Trading",reference:"E07",name:"Annual review"},
        "engagements/one/submissions":of([version]),
        "engagements/one/reports":of([{...report,current_id:issued?"edition":null}]),
        "submissions/v1":{submission:version,summary:"The assessment covers the finance department.",gaps:[],overview:{findings:25,assets:1,services:4,relations:0,receipts:[],operations:[],scope:{limits:["Office"],exclusions:[]}}},
        "submissions/v1/items":of(Array.from({length:25},(_,i)=>({item_id:"item-"+i,title:"Access policy "+(i+1),
          values:[{key:"severity",value:"medium"}],evidence:[{locator:"line "+(i+1),field:"title"}]}))),
        "reports/r1/editor":editor,"reports/r1/preview":{version:editor.version,template_release:"assessment-en-1",
          preview_digest:"c".repeat(64),issues:[],sections:["Executive Summary","Scope and Coverage","Assets and Services","Findings","Recommendations","Evidence Index"]},
        "reports/r1/issue":{job_id:"j1",state:"queued"},"jobs/j1":{state:"done"},
        "reports/r1/versions":of(issued?[{id:"edition",revision:1,sha256:"d".repeat(64),issued_at:"2026-12-24T10:00:00Z",replaced_at:null}]:[])
      };
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[path]??of([]))});
    });
    const click=s=>page.locator(s).setTimeout(10000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:11000});
    const fits=()=>page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1);
    await page.setViewport({width:1280,height:720});
    await page.goto(start());
    await wait("[data-report-text]");
    await page.type("[data-report-text]","Manual assessment of office access.");
    await page.type("[data-action]","Review privileges with the account owner.");
    await click("[data-save-report]");
    await wait("[data-preview-report]:enabled");
    await page.type("[data-report-text]"," Verified.");
    await page.waitForFunction(()=>!document.querySelector("[data-preview-report]").disabled,{timeout:14000});
    assert.ok(editor.working_text.endsWith("Verified."),"idle save");
    await wait("[data-preview-report]:enabled");
    assert.ok(await fits());
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d101-editor.png"});
    await click("[data-preview-report]");
    await wait("[data-issue-report]");
    assert.ok((await page.$eval(".rvWriter",e=>e.textContent)).includes("Included · Office"));
    assert.ok(await fits());
    assert.equal(editor.recommendations[0].item_id,"item-0");
    assert.equal(editor.recommendations[0].provenance,"manual");
    await click("[data-issue-report]");
    await wait("[data-download-report]");
    await click("[data-download-report]");
    await wait(".rvConfirm [role=alert]");
    assert.match(await page.$eval(".rvConfirm [role=alert]",e=>e.textContent),/Download blocked/);
    assert.ok(await fits());
    await page.setViewport({width:1536,height:864});
    for(role of ["manager","analyst"]){
      await page.goto(start());
      await wait("[data-report-status]");
      assert.equal(await page.$("[data-report-text]"),null);
      assert.equal(!!await page.$("[data-download-report]"),role==="manager");
      assert.ok(await fits());
    }
    assert.deepEqual(errors,[]);
    console.log("D10.1 laptop manual editor, preview, issue and role separation OK");
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
