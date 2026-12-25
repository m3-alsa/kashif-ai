// Single laptop journey with isolated API replies and real reader contracts.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const registry=require("../../packages/reader-contracts.json");
const id="00000000-0000-4000-8000-000000000111",period=id.replace("111","222"),taskId=id.replace("111","333");
const items=items=>({items,next_cursor:null,total:items.length});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[];
    await page.setViewport({width:1366,height:768});
    await page.setRequestInterception(true);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    const job={id,period_id:period,name:"Office systems assessment",client_name:"Example Office",reference:"LAB-07",
      starts_at:"2026-01-01",ends_at:"2028-01-01",status:"active"};
    const readers=Object.keys(registry).map(source=>({id:source,name:source==="nmap"?"Office inventory":"Policy review",source,active:true,health:{readiness:'ready',stale:false,measured_at:null}}));
    const batch={id:id.replace("111","444"),reference:"Test",version:1,completeness:"complete"};
    const firstFile={id:id.replace("111","555"),batch_id:batch.id,number:1,original_name:"office.xml",
      sha256:"cd".repeat(32),media_type:"application/xml",size_bytes:441,received_at:"2026-02-01"};
    let firstBatch=false,received=false,sessionStatus=200,task,role="analyst",copies=0,uploads=0;
    const base="engagements/"+id;
    page.on("request",req=>{
      const url=new URL(req.url());
      if(!url.pathname.startsWith("/api/v1/"))return req.continue();
      const path=url.pathname.slice(8);
      if((path==="auth/session"||path===base)&&sessionStatus!==200)return req.respond({
        status:sessionStatus,contentType:"application/json",
        body:JSON.stringify({code:sessionStatus===403?"sign_in_required":"unavailable"})
      });
      const reply=body=>req.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
      if(req.method()==="POST"){
        if(req.headers()["x-period-id"]!==period||!req.headers()["idempotency-key"])errors.push("scope");
        if(path===base+"/batches"&&!firstBatch){firstBatch=true;return reply(batch);}
        if(path==="batches/"+batch.id+"/receipts"){
          if(received||req.headers()["x-expected-version"]!=="1")errors.push("unexpected evidence upload");
          received=true;return reply(firstFile);
        }
        if(path===base+"/batches")return reply({id:"batch",reference:"Test",version:1});
        if(path==="batches/batch/receipts"){
          if(req.headers()["x-expected-version"]!==String(1+uploads))errors.push("batch version");
          return reply({id:"file",batch_id:"batch",original_name:"office.xml",size_bytes:55,number:++uploads,sha256:"ab".repeat(32)});
        }
        if(path===base+"/tasks"){
          task={...JSON.parse(req.postData()),id:taskId,state:"draft",version:1,number:4};
          return reply(task);
        }
        if(path==="receipts/file/copies"){copies++;return reply({job_id:"copy1"});}
        errors.push(path);
      }
      const routes={"auth/session":{user:{role,display_name:"Dana Lee"},period_id:period},"auth/csrf":{csrf_token:"test"},
        [base]:job,[base+"/scope"]:{limits:["Training office"],exclusions:["Production"]},
        [base+"/tasks"]:items(task?[task]:[]),["tasks/"+taskId]:task,readers:items(readers),
        [base+"/batches"]:items(uploads?[{...batch,id:"batch"}]:firstBatch?[{...batch,id:id.replace("111","666"),reference:"Other"},batch]:[]),
        ["batches/"+batch.id+"/receipts"]:items(received?[firstFile]:[]),
        ["receipts/"+firstFile.id]:firstFile,
        ["receipts/"+firstFile.id+"/integrity"]:items([{copy_kind:"original",outcome:"verified"}]),
        "receipts/file":{id:"file",batch_id:"batch",number:1,original_name:"office.xml",sha256:"ab".repeat(32),size_bytes:441,received_at:"2026-02-01"},
        "receipts/file/integrity":items((copies?["original","working"]:["original"]).map(copy_kind=>({copy_kind,outcome:"verified"}))),
        "jobs/copy1":{state:"done"}};
      for(const {source} of readers){
        const profile={...registry[source],id:"v-"+source,revision:1,profile_id:source,version:1,state:"published"};
        const draft=role==="manager"&&source==="nuclei"?{...profile,id:"next",revision:2,state:"draft"}:null;
        routes["readers/"+source+"/versions"]=items(draft?[profile,draft]:[profile]);
        routes["profiles/"+profile.id]=profile;
        if(draft)routes["profiles/next"]=draft;
      }
      return reply(routes[path]??items([]));
    });
    const click=s=>page.locator(s).setTimeout(5000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:5000});
    const open=path=>page.goto(process.env.WEB_ORIGIN+path);
    const path="/composer?case="+id+"&period="+period;
    await open("/files?case="+id+"&period="+period);
    await wait("[data-evidence]");
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/results-entry.png"});
    assert.match(await page.$eval("[data-upload]",el=>el.textContent),/Upload results/);
    await click("[data-upload]");
    await wait("dialog[open] [name=reference]");
    for(const [field,value] of Object.entries({reference:"Test",source:"Example",coverage:"Office",missing_reason:"Unknown"})){
      await page.type("dialog[open] [name="+field+"]",value);
    }
    await click("dialog[open] button[type=submit]");
    const resultPicker=await wait("dialog[open] input[type=file]");
    await page.waitForFunction(b=>new URL(location.href).searchParams.get("batch")===b,{},batch.id);
    assert.equal(received,false);
    await resultPicker.uploadFile(".local/reader-kit/profiles/nmap.json");
    await wait("dialog[open] button[type=submit]:disabled");
    await resultPicker.uploadFile(".local/reader-kit/inputs/office.xml");
    await click("dialog[open] button[type=submit]:enabled");
    await wait("[data-selected='1']");
    assert.equal(received,true);
    assert.equal(new URL(page.url()).searchParams.get("batch"),batch.id);
    assert.equal(uploads,0);
    await open(path);
    await click('.railChildren a[href*="task=new"]');
    // A late rejection or an unavailable session check must not discard an unsaved task.
    await wait("[name=task-name]:enabled");
    await page.type("[name=task-name]","Keep this draft");
    const draft=await page.$eval("[name=task-name]",el=>el.value);
    const recheck=()=>page.evaluate(()=>window.dispatchEvent(new Event("session-ended")));
    sessionStatus=503;
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await wait("[data-session-retry]");
    await page.waitForSelector(".console[hidden][inert] .composer[hidden][inert] [name=task-name]",{timeout:2000});
    sessionStatus=200;
    await wait("[name=task-name]");
    assert.equal(await page.$eval("[name=task-name]",el=>el.value),draft);
    await click("[data-quick-training]");
    await wait("[name=sample]:enabled");
    assert.equal(await page.$$eval("[data-row]",rows=>rows.length),2);
    await click("[data-save-task]");
    await wait("[data-preview]:enabled");
    assert.equal(task.rows.length,2);
    assert.ok(task.rows.every(row=>row.profile_version_id&&row.inputs.length===1));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1),"editor overflow");
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/reader-editor.png"});
    await click("[data-preview]");await wait("[data-launch]:enabled");
    await open(path+"&task=new");
    await click("[data-add=nmap]");
    await wait("[data-browse-receipts]");
    assert.match(await page.$eval("[data-browse-receipts]",el=>el.textContent),/Upload.*XML/);
    await click('[aria-label="Duplicate 1"]:enabled');
    await click("[data-test-files]");
    assert.equal(uploads,0);
    await click("[data-accept-files]");
    await wait("[data-linked-receipt]");
    assert.equal(uploads,1);
    await click("[data-prepare-all]");
    await wait("[data-copy-state=verified]");
    assert.equal(copies,1);
    await click("[data-save-task]");
    await wait("[data-preflight]");
    assert.ok(task.rows.every(row=>row.inputs[0].receipt_id==="file"));
    await click('[aria-label="File readers sections"]');
    await click('.railChildren a[href="/integrations/nuclei"]');
    await wait('[download="office.jsonl"]');
    assert.equal(await page.$("[data-import-profile]"),null);
    role="manager";
    await open("/integrations/nuclei");
    await wait("[data-import-profile]");
    assert.match(await page.$eval(".kitTools",el=>el.textContent),/nuclei.json.*64 KiB/);
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/reader-entry.png"});
    await click("[data-import-profile]");
    const existing=await wait(".kitImport input");
    assert.equal(new URL(page.url()).searchParams.get("revision"),"next");
    await existing.uploadFile(".local/reader-kit/profiles/nuclei.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("Settings loaded"));
    await open("/integrations/nmap");
    await wait("[data-import-profile]");
    assert.match(await page.$eval(".kitTools",el=>el.textContent),/nmap.json.*64 KiB/);
    await click("[data-import-profile]");
    const picker=await wait(".kitImport input");
    assert.ok(await picker.evaluate(el=>document.activeElement===el));
    await picker.uploadFile(".local/reader-kit/profiles/nuclei.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("No settings changed"));
    await picker.uploadFile(".local/reader-kit/profiles/nmap.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("Settings loaded"));
    assert.match(await page.$eval(".kitImport [role=status]",s=>s.textContent),/Settings loaded/);
    sessionStatus=403;
    await recheck();
    await wait("[name=login]");
    assert.equal(await page.$(".console"),null);
    assert.deepEqual(errors,[]);
    console.log("PASS first upload pinned to new batch, incompatible files rejected, transient session recovery, confirmed sign-out, reader setup, sidebar, two training rows, verified shared copy and profile import");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
