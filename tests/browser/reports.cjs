// Laptop-only transport fixture. Never edit or issue a customer report.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");

async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    let role="reviewer",editor={version:1,working_text:null,recommendations:[]},issued=false;
    const assistant={enabled:true,ready:true,model_release:"Synthetic local model"};
    let requests=[],entries=[],mismatch=false;
    let templates=[],templatePost;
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
      if(path==="reports/r1/templates"){
        if(r.headers()["x-period-id"]!==role)errors.push("template period");
        if(r.method()==="POST"){
          if(r.headers()["x-expected-version"]!==String(templates[0]?.version??0))errors.push("template version");
          templatePost=JSON.parse(r.postData());
          templates=[{...templatePost,id:"ca36f192-138d-41b1-9e4f-05e98055efc0",version:(templates[0]?.version??0)+1}];
        }
        return r.respond({status:200,contentType:"application/json",body:JSON.stringify({items:templates})});
      }
      if(path==="reports/r1/file"){
        if(u.searchParams.get("version_id")!=="edition"||r.headers()["x-period-id"]!==role)errors.push("download scope");
        return r.respond({status:200,contentType:"application/octet-stream",body:"tampered bytes"});
      }
      if(path==="reports/r1/editor"&&r.method()==="PUT")editor={version:editor.version+1,...JSON.parse(r.postData())};
      if(path==="reports/r1/issue"){
        if(JSON.parse(r.postData()).template_release!=="assessment-ar-1")errors.push("changed report language");
        issued=true;
      }
      if(role!=="reviewer"&&path==="reports/r1/editor")errors.push("editor leak");
      if(path==="decisions/d1/suggestions"&&r.method()==="POST"){
        const selection=JSON.parse(r.postData());
        assert.equal(selection.snapshot_id,"s1");
        const first=!requests.length;
        requests.unshift({id:first?"a":"b",model_release:assistant.model_release,version:1,state:first?"working":"succeeded"});
        entries=selection.items.map((item_id,i)=>({id:"s"+i,item_id,version:1,choice:"pending",
          proposal:"Review account ownership. Confirm the assigned owner and record the verification date."}));
      }
      if(path==="suggestions/a/cancel")requests[0].state="cancelled";
      if(path.startsWith("suggestion-items/")){
        const entry=entries.find(v=>v.id===path.split("/")[1]),body=JSON.parse(r.postData());
        assert.equal(body.report_version,editor.version);
        entry.choice=body.choice;
        if(entry.choice!=="rejected"){
          editor.version++;
          editor.recommendations=editor.recommendations.filter(v=>v.item_id!==entry.item_id).concat([
            {item_id:entry.item_id,body:body.body??entry.proposal,provenance:"assisted",suggestion_item_id:entry.id}]);
        }
      }
      const routes={
        "decisions/d1/suggestions":of(requests),"suggestions/b/items":of(entries),
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:role},"auth/csrf":{csrf_token:"test"},
        "engagements/one":{id:"one",period_id:role,client_name:"Cedar Trading",reference:"E07",name:"Annual review"},
        "engagements/one/submissions":of([version]),
        "engagements/one/reports":of([{...report,current_id:issued?"edition":null}]),
        "submissions/v1":{submission:mismatch?{...version,sha256:"0".repeat(64)}:version,summary:"The assessment covers the finance department.",gaps:[],overview:{findings:19,occurrences:25,assets:1,services:4,relations:0,receipts:[{id:"ev",number:9,original_name:"review.jsonl",sha256:"a".repeat(64)}],operations:[],tasks:[],attempts:[],scope:{limits:["Office"],exclusions:[]}}},
        "submissions/v1/items":of(Array.from({length:25},(_,i)=>({item_id:"item-"+i,title:"Access policy "+(i+1),
          values:[{key:"severity",value:"medium"},{key:"asset_id",value:i<3?"asset-a":"asset-b"},{key:"priority",value:"2"}],
          evidence:[{locator:"line "+(i+1),field:"title",receipt_id:"ev",reading_id:"reading-7",observation_id:"obs-"+i,batch_id:"batch-5",job_id:"job-4"}]}))),
        "reports/r1/editor":{...editor,assistant,client:"Frozen client",case:"Accepted case",period:"2026",
          inventory:[{id:"asset-a",name:"Frozen desktop",services:["Local service"]},{id:"asset-b",name:"Frozen laptop",services:[]}]},
        "reports/r1/preview":{version:editor.version,template_release:r.headers()["accept-language"]==="ar"?"assessment-ar-1":"assessment-en-2",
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
    mismatch=true;
    await page.goto(start());
    await wait("[data-report-unavailable]");
    assert.equal(await page.$("[data-report-text]"),null);
    mismatch=false;
    await page.goto(start());
    await wait("[data-report-text]");
    if(process.env.DYNAMIC_ONLY){
      await require("./report-facts.cjs")({page,click,wait,start,editor:()=>editor});
      assert.deepEqual(errors,[]);
      return;
    }
    if(process.env.BRAND_ONLY){
      await require("./report-brand.cjs")({page,click,wait,editor:()=>editor,template:()=>templatePost});
      assert.deepEqual(errors,[]);
      return;
    }
    if(process.env.DOCUMENT_ONLY){
      await require("./report-document.cjs")({page,click,wait,start,editor:()=>editor});
      assert.deepEqual(errors,[]);
      return;
    }
    await click("[data-open-studio=summary]");
    await wait("[data-studio] textarea");
    const attach=(...files)=>page.$eval("[data-attach]",(input,files)=>{
      const data=new DataTransfer();
      files.forEach((text,i)=>data.items.add(new File([text],i?"brief.txt":"assessment.txt",{type:"text/plain"})));
      input.files=data.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    },files);
    assert.ok(await page.$("[data-attach][multiple]"),"attach a set of templates");
    await page.$("[data-attach]").then(input=>input.uploadFile(
      "docs/report-templates/summary-management.txt","docs/report-templates/summary-coverage.txt"));
    await page.waitForSelector('[data-library] option[value="file-1"]');
    assert.match(await page.$eval("[data-template-preview]",el=>el.innerText),/النتائج الفريدة: 19/);
    await attach("{{invalid}}");
    await wait("[data-studio] [role=alert]");
    assert.ok(await page.$("[data-insert]:disabled"));
    await attach("Scope {{summary}} · {{count}} / {{occurrences}}\n• مراجعة النطاق","Brief {{count}}");
    await wait("[data-insert]:enabled");
    await page.select("[data-library]","file-1");
    assert.equal(await page.$eval("[data-template-preview]",el=>el.innerText),"Brief 19");
    await page.select("[data-library]","file-0");
    assert.match(await page.$eval("[data-template-preview]",el=>el.innerText),/finance department.*19 \/ 25/);
    const template=await page.$eval("[data-export-template]",el=>decodeURIComponent(el.href));
    assert.ok(template.endsWith("Scope {{summary}} · {{count}} / {{occurrences}}\n• مراجعة النطاق")&&!template.includes("finance"));
    await click("[data-insert]");
    assert.equal(await page.$eval("[data-report-text]",el=>el.value),"");
    assert.ok(await page.$eval("[data-studio]",el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight));
    await page.type(".studioSearch input:first-child","Scope");
    await page.type(".studioSearch input:nth-child(2)","Coverage");
    await click("[data-replace]");
    assert.match(await page.$eval("[data-paper]",el=>el.value),/^Coverage/);
    await click("[data-apply-studio]");
    assert.match(await page.$eval("[data-report-text]",el=>el.value),/finance department.*19 \/ 25/);
    await click("[data-open-studio=summary]");
    await wait("[data-library]");
    assert.equal(await page.$eval('[data-library] option[value="file-1"]',el=>el.textContent),"brief.txt");
    await attach("Changed {{count}}","Wrong scope {{finding}}");
    await wait("[data-studio] [role=alert]");
    await page.select("[data-library]","file-1");
    assert.equal(await page.$eval("[data-template-preview]",el=>el.innerText),"Brief 19","failed replacement preserved library");
    await page.keyboard.press("Escape");
    await page.type("[data-report-text]","Manual assessment of office access.");
    await page.type("[data-action]","Review privileges with the account owner.");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval("[data-save-report]",e=>e.textContent),/حفظ/);
    assert.match(await page.$eval(".rvEdit:has([data-action])",el=>el.innerText),/متوسطة/);
    await click("[data-open-studio=action]");
    await wait("[data-studio]");
    assert.equal(await page.$('[data-library] option[value="file-1"]'),null);
    await page.$("[data-attach]").then(input=>input.uploadFile(
      "docs/report-templates/action-verification.txt","docs/report-templates/action-followup.txt"));
    await page.waitForSelector('[data-library] option[value="file-1"]');
    assert.match(await page.$eval("[data-template-preview]",el=>el.innerText),/دليل الإغلاق/);
    assert.match(await page.$eval("[data-template-preview]",el=>el.innerText),/Access policy 1/);
    assert.equal(await page.$eval("[data-studio]",el=>getComputedStyle(el).direction),"rtl");
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/studio-ar.png"});
    await page.keyboard.press("Escape");
    await wait("[data-report-sources]");
    assert.equal(await page.$eval("[data-action]",el=>el.value),"Review privileges with the account owner.");
    await click("[data-open-studio=action]");
    await click("[data-insert]");
    await click("[data-apply-studio]");
    await click("[data-report-sources] summary");
    await wait('[data-citation="obs-0"]');
    const citation='[data-citation="obs-0"]';
    assert.match(await page.$eval(citation,e=>e.innerText),/EV-009.*review.jsonl/);
    await click(citation+" summary");
    const proof=await page.$eval(citation,e=>e.innerText);
    for(const value of ["reading-7","obs-0","batch-5","a".repeat(64)])assert.ok(proof.includes(value));
    assert.ok(await fits());
    await click("[data-next-missing]");
    assert.equal(await page.$(citation),null);
    assert.equal(await page.$eval(".rvEdit select",e=>e.value),"1");
    assert.ok(await fits());
    await page.select(".appBar [data-language]","en");
    await click("[data-save-report]");
    await wait("[data-preview-report]:enabled");
    await page.type("[data-report-text]"," Verified.");
    await page.waitForFunction(()=>!document.querySelector("[data-preview-report]").disabled,{timeout:14000});
    if(process.env.WORD_PYTHON){
      require("node:child_process").execFileSync(process.env.WORD_PYTHON,["-B","tests/integration/template_word.py"],{
        input:JSON.stringify(editor),stdio:["pipe","inherit","inherit"]});
    }
    assert.ok(editor.working_text.endsWith("Verified."),"idle save");
    await wait("[data-preview-report]:enabled");
    assert.ok(await fits());
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d101-editor.png"});
    await click("[data-live-proof]");
    assert.equal(await page.$eval("[data-proof-text]",el=>el.textContent),await page.$eval("[data-report-text]",el=>el.value));
    assert.equal(await page.$("[data-issue-report]"),null);
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/live-proof.png"});
    await click("[data-live-proof]");
    await click("[data-preview-report]");
    await wait("[data-issue-report]");
    await page.evaluate(()=>{
      Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copied=text;}}});
      window.print=()=>{window.printCalled=true;};
    });
    await click(".previewTools button:first-child");
    assert.match(await page.evaluate(()=>window.copied),/Included · Office/);
    await click(".previewTools button:nth-child(2)");
    assert.ok(await page.evaluate(()=>window.printCalled));
    assert.ok((await page.$eval(".rvWriter",e=>e.textContent)).includes("Included · Office"));
    assert.ok(await fits());
    await click("[data-report-index] > summary");
    const index=await page.$eval("[data-report-index]",e=>e.innerText);
    for(const value of ["EV-009","review.jsonl","F-001","line 1","F-025","line 25"])assert.ok(index.includes(value),value);
    assert.ok(await fits());
    assert.equal(editor.recommendations[0].item_id,"item-0");
    assert.equal(editor.recommendations[0].provenance,"manual");
    const review='[data-report-check="item-0"]';
    assert.ok(await page.$(review),"empty Arabic recommendation labels need a link to the original item");
    assert.equal(await page.$("[data-report-check=summary]"),null,"a filled summary was flagged");
    await click(review);
    await wait("[data-action]");
    assert.equal(await page.$eval(".rvEdit select",el=>el.value),"0");
    assert.equal(await page.$eval("[data-action]",el=>el.value.slice(el.selectionStart,el.selectionEnd)),"الإجراء الموصى به:");
    assert.ok(await fits());
    await page.goto(start());
    await click("[data-assist]");
    await click("[data-request-assist]:enabled");
    await click("[data-cancel-assist]");
    await wait("[data-request-assist]:enabled");
    await page.waitForFunction(()=>document.querySelector(".rvAssistant").textContent.includes("cancelled"));
    for(let i=2;i<=4;i++)await click(".rvAssistant label:nth-of-type("+i+") input");
    assert.equal(await page.$$eval(".rvAssistant input:disabled",nodes=>nodes.length),21);
    await click("[data-request-assist]");
    await wait("[data-keep]");
    assert.ok(await fits());
    assert.equal(editor.recommendations.length,1);
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d102-assistant.png"});
    await click("[data-reject]");
    await wait("[data-choice=rejected]");
    await click("[data-edit-suggestion]");
    await page.type(".rvAssistant textarea","Reviewed. ");
    await click("[data-apply-edit]");
    await wait("[data-choice=edited]");
    await click("[data-keep]");
    await wait("[data-choice=kept]");
    assert.equal(editor.recommendations.length,3);
    assert.equal(editor.recommendations[0].provenance,"manual");
    assert.equal(editor.recommendations[1].provenance,"assisted");
    await click("[data-manual]");
    await page.select(".appBar [data-language]","ar");
    await click("[data-preview-report]:enabled");
    await wait("[data-report-language]");
    assert.match(await page.$eval("[data-report-language]",e=>e.innerText),/العربية/);
    await page.select(".appBar [data-language]","en");
    assert.match(await page.$eval("[data-report-language]",e=>e.innerText),/Arabic/);
    assert.ok(await fits());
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
    console.log("D10.1 / D10.2 laptop assistance, cancel, reject, edit, keep, manual editor, preview, issue and role separation OK");
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
