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
    let overflow=false,multiple=false,firstBatch=false,received=false,sessionStatus=200,task,role="analyst",copies=0,uploads=0;
    const uploadKeys=[];
    let sampleBatches=0;
    const base="engagements/"+id;
    const differences=Array.from({length:28800},(_,i)=>{
          const host=Math.floor(i/48)+1;
          const slot=i%48;
          return {locator:"/nmaprun/host["+host+"]"+(slot<2?"":"/ports/port["+Math.ceil((slot-1)/6)+"]"),
            field:slot===0?"address":"field"+slot,before:i<2?"previous":null,
            after:slot===0?"fleet-"+host:slot===1?null:"sample"};
        });
    const writes={copies:[],readings:[],apply:[]};
    let approved=false,failNextPage=true,withdrawn=false;
    const observedPages=[];
    let native=false,rejected=false,emptyLibrary=false;
    const nativeBatches=[],nativeFiles=[];
    const guided="receipts/"+firstFile.id+"/";
    page.on("request",req=>{
      const url=new URL(req.url());
      if(!url.pathname.startsWith("/api/v1/"))return req.continue();
      const path=url.pathname.slice(8);
      if((path==="auth/session"||path===base)&&sessionStatus!==200)return req.respond({
        status:sessionStatus,contentType:"application/json",
        body:JSON.stringify({code:sessionStatus===403?"sign_in_required":"unavailable"})
      });
      const reply=body=>req.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
      if(native){
        if(path===base+"/batches"){
          if(req.method()==="POST"){
            const next={...JSON.parse(req.postData()),id:id.replace("111",String(700+nativeBatches.length)),version:1};
            nativeBatches.push(next);return reply(next);
          }
          return reply(items(nativeBatches));
        }
        const group=nativeBatches.find(b=>path==="batches/"+b.id+"/receipts");
        if(group){
          if(req.method()==="GET")return reply(items(nativeFiles.filter(r=>r.batch_id===group.id)));
          if(group.source==="Nuclei"&&!rejected){
            rejected=true;
            return req.respond({status:415,contentType:"application/json",body:JSON.stringify({
              code:"unsupported_format",issues:[{code:"invalid_jsonl",path:"/file/lines/17"}]})});
          }
          const xml=group.source==="Nmap";
          const file={...firstFile,id:id.replace("111",String(800+nativeFiles.length)),batch_id:group.id,
            original_name:xml?"office.xml":"office.jsonl",media_type:xml?"application/xml":"application/x-ndjson"};
          nativeFiles.push(file);return reply(file);
        }
        const file=nativeFiles.find(r=>path.startsWith("receipts/"+r.id));
        if(file)return reply(path.endsWith("integrity")?items([{copy_kind:"original",outcome:"verified"}]):
          path.endsWith("readings")?items([]):file);
      }
      if(path==="readings/report/observations"){
        const offset=Number(url.searchParams.get("cursor")||0);
        const limit=Number(url.searchParams.get("limit"));
        observedPages.push(offset);
        if(withdrawn)return req.respond({status:403,contentType:"application/json",
          body:JSON.stringify({code:"forbidden",message:"Forbidden.",issues:[]})});
        if(offset===50&&failNextPage){
          failNextPage=false;
          return req.abort("failed");
        }
        return reply({items:Array.from({length:limit},(_,i)=>({id:"obs-"+(offset+i),ordinal:offset+i+1,
          kind:"host",locator:"entry/"+(offset+i),normalized:[],field_sources:[]})),
          total:6000,next_cursor:offset+limit<6000?String(offset+limit):null});
      }
      if(req.method()==="POST"){
        if(req.headers()["x-period-id"]!==period||!req.headers()["idempotency-key"])errors.push("scope");
        if(path==="readings/report/apply"){
          writes.apply.push({key:req.headers()["idempotency-key"],body:JSON.parse(req.postData())});
          if(writes.apply.length===1)return req.abort("failed");
          if(writes.apply.length===2)return req.respond({status:409,contentType:"application/json",
            body:JSON.stringify({code:"pending",message:"Pending.",issues:[]})});
          approved=true;
          return reply({id:"approval"});
        }
        if(path===guided+"copies"||path===guided+"readings"){
          const action=path.slice(guided.length),calls=writes[action];
          calls.push({key:req.headers()["idempotency-key"],body:JSON.parse(req.postData())});
          if(calls.length===1)return req.abort("failed");
          return reply({job_id:action+"-job",state:"queued"});
        }
        if(path===base+"/batches"&&!firstBatch){firstBatch=true;return reply(batch);}
        if(path==="batches/"+batch.id+"/receipts"){
          if(received||req.headers()["x-expected-version"]!=="1")errors.push("unexpected evidence upload");
          received=true;return reply(firstFile);
        }
        if(path===base+"/batches"){sampleBatches++;return reply({id:"batch",reference:"Test",version:1});}
        if(path==="batches/batch/receipts"){
          uploadKeys.push(req.headers()["idempotency-key"]);
          if(uploadKeys.length===1)return req.abort("failed");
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
      const routes={diagnostics:{admission:"unknown",sampled_at:"2026-01-01T00:00:00Z",
          measured_at:"2026-01-01T01:00:00Z",pending:3,stale_leases:0,unconfirmed:1,committed_effects:36,wait_seconds:3600},
        "auth/session":{user:{role,display_name:"Dana Lee"},period_id:period},"auth/csrf":{csrf_token:"test"},
        ["tasks/"+taskId+"/monitor"]:{id:taskId,engagement_id:id,name:"Office review",number:5,
          scenario:"normal",policy:"wait",state:"running",version:3,last_seq:9,job_id:id,decisions:[],
          rows:Array.from({length:40},(_,i)=>({id:"row"+i,source:i===2?"csv":i%2?"nuclei":"nmap",
            position:i+1,state:i?"queued":"running",done:i?0:2,total:4,parents:i?["row0"]:[],reason:i?"dependency":null,version:1}))},
        preferences:{theme:"light",density:"comfortable",version:1,pinned:[],
          columns:["operation","state","progress","attempt","updated","next","activity"],widths:[226,140,140,140,172,140,140]},
        [base+"/workspace"]:{id,period_id:period,name:job.name,rows:role==="manager"?[]:Array.from({length:25},(_,i)=>({
          id:"op"+i,task_id:taskId,task_name:"Office review",task_number:5,position:i+1,
          source:i%2?"nuclei":"nmap",sample:true,state:i===2?"waiting":i?"completed":"running",reason:i===2?"backoff":null,done:i===2?1:i?4:2,total:4,
          health:{active:true,readiness:"ready",stale:false,measured_at:i?"2026-02-01T12:00:00Z":"2026-01-31T12:00:00Z"},profile:1,release:"catalog-1.0",attempts:[{id:"attempt"+i,number:1,reason:i===0?"review_ticket_A":null,outcome:i===2?"failed":i?"completed":"running",
          started:"2026-02-01T12:00:00Z",updated:"2026-02-01T12:01:00Z",ended:i?"2026-02-01T12:01:00Z":null,
          output_id:"preview"+i,outputs:[]}]}))},
        [base]:job,[base+"/scope"]:{limits:["Training office"],exclusions:["Production"]},
        [base+"/tasks"]:items(task?[task]:[]),["tasks/"+taskId]:task,readers:items(emptyLibrary?[]:readers),
        [base+"/batches"]:items(uploads?[{...batch,id:"batch"}]:firstBatch?[{...batch,id:id.replace("111","666"),reference:"Other"},batch]:[]),
        ["batches/"+batch.id+"/receipts"]:items(received?[firstFile]:[]),
        ["receipts/"+firstFile.id]:firstFile,
        "jobs/copies-job":{state:"done"},
        "readings/report/comparison":{comparison_id:"preview",context_version:1,differences:differences},
        [guided+"readings"]:items(writes.readings.length>=2?[{id:"report",job_id:"readings-job",
          outcome:overflow?undefined:{unique:5998,repeated:1,context:1,rejected:0},
          state:overflow?"failed":"complete",count:overflow?null:6000,applied:approved&&!overflow,profile_version_id:"v-nmap",
          issues:overflow?[{code:"row_limit",message:"Row limit",path:"file"}]:[],context_id:id,context_version:1}]:[]),
        [guided+"integrity"]:items((writes.copies.length>=2?["original","working"]:["original"]).map(copy_kind=>({copy_kind,outcome:"verified"}))),
        "receipts/file":{id:"file",batch_id:"batch",number:1,original_name:"office.xml",sha256:"ab".repeat(32),size_bytes:441,received_at:"2026-02-01"},
        "receipts/file/integrity":items((copies?["original","working"]:["original"]).map(copy_kind=>({copy_kind,outcome:"verified"}))),
        "jobs/copy1":{state:"done"}};
      for(const {source} of readers){
        const profile={...registry[source],id:"v-"+source,revision:1,profile_id:source,version:1,state:"published"};
        const draft=role==="manager"&&source==="nuclei"?{...profile,id:"next",revision:2,state:"draft"}:null;
        const other={...profile,id:"second",revision:2};
        const oversized={...profile,id:"small",input_spec:{...profile.input_spec,max_bytes:4}};
        routes["readers/"+source+"/versions"]=items(!multiple&&source==="mapped_xml"?[]:multiple&&source==="nmap"
          ?[profile,other,oversized]:draft?[profile,draft]:[profile]);
        routes["profiles/"+profile.id]=profile;
        if(draft)routes["profiles/next"]=draft;
      }
      return reply(routes[path]??items([]));
    });
    const click=s=>page.locator(s).setTimeout(5000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:5000});
    const open=path=>page.goto(process.env.WEB_ORIGIN+path);
    const path="/composer?case="+id+"&period="+period;
    await open("/workspace?case="+id+"&period="+period+"&task="+taskId);
    await click('[data-pin="1"]');
    await wait('[data-slot="0"]');
    await click('[data-pin="2"]');
    await wait('[data-slot="1"]');
    await click('[data-slot="1"] [data-tab="timeline"]');
    await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
    await click("[data-configure]");
    await click("[data-column=reason]");
    await click("[data-column=checked]");
    await click("[data-close-config]");
    const panes=new URL(page.url()).searchParams.get("panes");
    await page.select(".appBar [data-language]","ar");
    await wait("[data-sort=reason]");
    assert.match(await page.$eval(".wDesk h1",e=>e.innerText),/مساحة العمليات/);
    assert.equal(new URL(page.url()).searchParams.get("panes"),panes);
    assert.match(await page.$eval('[data-slot="1"] .wBody',e=>e.innerText),/بدء المحاولة/);
    assert.match(await page.$eval('[data-operation="op2"]',e=>e.innerText),/إعادة المحاولة بعد 5 ثوانٍ/);
    assert.match(await page.$eval('[data-slot="0"] .wBody',e=>e.innerText),/review_ticket_A/);
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/workspace-ar.png"});
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll(".wPanel")].every(el=>{
      const rect=el.getBoundingClientRect();
      return rect.width>300&&rect.bottom<=innerHeight+1;
    })&&document.documentElement.scrollWidth<=innerWidth+1),"both pinned panels fit");
    await page.setViewport({width:1200,height:800});
    await click('[data-pane="1"]');
    await click('[data-expand]');
    await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
    await click(".wCrumb button");
    await wait("[data-sort=reason]");
    await page.setViewport({width:1366,height:768});
    await wait("html[dir=rtl][data-theme=dark] [data-sort=reason]");
    await click(".appBar [data-theme-toggle]");
    await wait("html[dir=rtl][data-theme=light] [data-sort=reason]");
    await click(".appBar [data-theme-toggle]");
    await wait(".wDesk.dark");
    assert.ok(await page.$eval(".wScroll th",th=>{
      const luminance=color=>{
        const rgb=color.match(/\d+/g).slice(0,3).map(n=>Number(n)/255)
          .map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
        return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
      };
      const bg=luminance(getComputedStyle(th).backgroundColor);
      const fg=luminance(getComputedStyle(th.querySelector("button")).color);
      return bg<0.15&&(fg+0.05)/(bg+0.05)>=4.5;
    }),"dark table heading and contrast");
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/workspace-dark-ar.png"});
    await page.type(".wSearch input","قيد التنفيذ");
    await page.waitForFunction(()=>document.querySelectorAll("[data-operation]").length===1,{timeout:3000});
    await page.select(".appBar [data-language]","en");
    assert.equal(await page.$$eval("[data-operation]",rows=>rows.length),1);
    await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
    await wait("[data-sort=reason]");
    await click("[data-clear]");
    await wait('[data-pin="2"]');
    await click("[data-sort=checked]");
    await wait('[aria-sort="ascending"] [data-sort=checked]');
    assert.equal(await page.$eval("[data-operation]",el=>el.dataset.operation),"op0","sort timestamps across month boundaries");
    await open("/monitor?case="+id+"&period="+period+"&task="+taskId);
    await wait("[data-monitor=running]");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".mMetrics",e=>e.innerText),/جميع العمليات/);
    assert.match(await page.$eval('[data-position="3"]',e=>e.innerText),/CSV/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1),"monitor overflow");
    assert.equal(await page.$eval(".mScroll progress + small",el=>getComputedStyle(el).direction),"ltr");
    assert.ok(await page.$eval(".mScroll",el=>{
      const head=el.querySelector("th");
      const top=head.getBoundingClientRect().top;
      el.scrollTop=el.scrollHeight;
      const fixed=el.scrollTop>0&&Math.abs(head.getBoundingClientRect().top-top)<2;
      el.scrollTop=0;
      return fixed;
    }),"the operation headings must stay visible while scrolling");
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/monitor-ar.png"});
    await page.type(".mFind input","قيد التنفيذ");
    await page.waitForFunction(()=>document.querySelectorAll("[data-position]").length===1,{timeout:3000});
    await click(".mTitle [data-action=pause]");
    await wait(".mDialog[open]");
    assert.match(await page.$eval(".mDialog",e=>e.innerText),/إيقاف مؤقت/);
    await page.keyboard.press("Escape");
    await page.select(".appBar [data-language]","en");
    assert.equal(await page.$$eval("[data-position]",rows=>rows.length),1);
    assert.deepEqual(errors,[]);
    native=true;
    const filesPath="/files?case="+id+"&period="+period;
    await open(filesPath);
    await wait("[data-evidence]");
    await page.setViewport({width:390,height:850});
    await page.select(".appBar [data-language]","ar");
    await click(".appBar [data-theme-toggle]");
    await wait("html[dir=rtl][data-theme=light] .nativeImport");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click(".appBar [data-theme-toggle]");
    await page.select(".appBar [data-language]","en");
    await page.setViewport({width:1366,height:768});
    const pickerNative=await page.$("[data-native-files]");
    assert.ok(pickerNative,"native pair import should be available to the assigned analyst");
    await pickerNative.uploadFile(".local/reader-kit/inputs/office.xml",".local/reader-kit/inputs/office.jsonl");
    for(const source of ["Nmap","Nuclei"]){
      if(source==="Nuclei")await click("[data-next-file]");
      await wait("dialog[open] [name=reference]");
      assert.equal(await page.$eval("dialog[open] [name=source]",el=>el.value),source);
      await page.type("dialog[open] [name=coverage]","Office");
      await page.type("dialog[open] [name=missing_reason]","External");
      await click("dialog[open] button[type=submit]");
      await wait("dialog[open] [data-pinned-file]");
      await click("dialog[open] button[type=submit]");
      if(source==="Nuclei"){
        await wait("dialog[open] [role=alert]");
        assert.match(await page.$eval("dialog[open] [role=alert]",e=>e.textContent),/17/);
        assert.equal(nativeFiles.length,1);
        await (await page.$("dialog[open] input[type=file]")).uploadFile(".local/reader-kit/inputs/first.jsonl");
        await click("dialog[open] button[type=submit]");
      }
      await wait('[data-selected="1"]');
      await page.waitForFunction(n=>document.querySelectorAll("[data-native-receipt]").length===n,{},source==="Nmap"?1:2);
      await page.waitForFunction(s=>document.querySelector("[data-profile-choice]")?.value==="v-"+s,{},source.toLowerCase());
    }
    assert.deepEqual(nativeBatches.map(x=>x.source),["Nmap","Nuclei"]);
    assert.deepEqual(nativeFiles.map(x=>x.batch_id),nativeBatches.map(x=>x.id));
    role="reviewer";await open(filesPath);await wait("[data-evidence]");
    assert.equal(await page.$("[data-native-files]"),null);
    assert.equal(await page.$("[data-start-reading]"),null);
    role="analyst";native=false;
    await open(filesPath);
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
    assert.match(await page.$eval("dialog[open] [role=status]",el=>el.textContent),/Nmap XML/);
    await click("dialog[open] button[type=submit]:enabled");
    await wait("[data-selected='1']");
    assert.equal(received,true);
    await wait("[data-readings]");
    assert.ok(await page.$("[data-start-reading]"),"original must be readable before a manual copy");
    await page.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.value==="v-nmap",{timeout:3000});
    assert.equal(await page.$eval("[data-start-reading]",el=>el.disabled),true);
    await page.type("[data-read-reason]","Check saved inventory");
    await wait("[data-start-reading]:enabled");
    await page.select(".appBar [data-language]","ar");
    assert.equal(await page.$eval("[data-read-reason]",el=>el.value),"Check saved inventory");
    assert.equal(await page.$eval("[data-profile-choice]",el=>el.value),"v-nmap");
    assert.match(await page.$eval("[data-start-reading]",el=>el.textContent),/تجهيز/);
    await wait(".fileCheck[data-outcome=verified]");
    assert.match(await page.$eval(".fileCheck span",n=>n.textContent),/تم التحقق/);
    await page.select(".appBar [data-language]","en");
    assert.match(await page.$eval("[data-start-reading]",el=>el.textContent),/Prepare.*read/);
    multiple=true;
    await click("[data-readings] .fileBar button");
    await page.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.options.length===4,{timeout:3000});
    assert.equal(await page.$eval("[data-read-reason]",el=>el.value),"Check saved inventory");
    await page.reload();
    await page.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.options.length===4,{timeout:3000});
    assert.ok(await page.$("[data-profile-choice] option[value=v-mapped_xml]"));
    assert.equal(await page.$eval("[data-profile-choice]",el=>el.value),"");
    assert.equal(await page.$("[data-profile-choice] option[value=small]"),null);
    await page.select("[data-profile-choice]","v-nmap");
    await page.type("[data-read-reason]","Check saved inventory");
    multiple=false;
    assert.equal(writes.copies.length,0);
    await click("[data-start-reading]");
    await wait(".readAction [role=alert]");
    assert.equal(writes.readings.length,0);
    assert.equal(await page.$eval("[data-read-reason]",el=>el.disabled),true);
    await click("[data-start-reading]");
    await page.waitForFunction(()=>document.querySelector("[data-start-reading]")?.textContent.includes("Resume")
      &&document.querySelector("[data-copy]")?.disabled===false);
    await click("[data-start-reading]");
    await wait("[data-reading-state=complete]");
    assert.match(await page.$eval("[data-import-outcome]",el=>el.innerText),/5,?998/);
    for(const calls of [writes.copies,writes.readings]){
      assert.equal(calls.length,2);
      assert.deepEqual(calls[0],calls[1]);
      assert.equal(calls[0].body.reason,"Check saved inventory");
    }
    assert.notEqual(writes.copies[0].key,writes.readings[0].key);
    assert.equal(writes.readings[0].body.profile_version_id,"v-nmap");
    assert.equal(await page.$("[data-applied]"),null);
    await wait("[data-observation]");
    const first=()=>page.$eval("[data-observation] summary",e=>e.textContent);
    assert.equal(await page.$$eval("[data-observation]",nodes=>nodes.length),50);
    assert.match(await first(),/^#1 /);
    await click("[data-obs-next]");
    await wait("[data-obs-error]");
    assert.match(await first(),/^#1 /);
    await click("[data-obs-next]");
    await page.waitForFunction(()=>document.querySelector("[data-observation] summary")?.textContent.startsWith("#51 "));
    await click("[data-obs-next]");
    await page.waitForFunction(()=>document.querySelector("[data-observation] summary")?.textContent.startsWith("#101 "));
    await page.select(".appBar [data-language]","ar");
    await click("[data-obs-previous]");
    await page.waitForFunction(()=>document.querySelector("[data-observation] summary")?.textContent.startsWith("#51 "));
    await click("[data-obs-first]");
    await page.waitForFunction(()=>document.querySelector("[data-observation] summary")?.textContent.startsWith("#1 "));
    assert.deepEqual(observedPages.slice(-6),[0,50,50,100,50,0]);
    assert.equal(writes.apply.length,0);
    await page.select(".appBar [data-language]","en");
    await click("[data-compare]");
    await wait("[data-apply]");
    const inView=()=>page.$eval("[data-apply]",el=>{
      const r=el.getBoundingClientRect();
      return r.bottom<=innerHeight&&r.top>=0&&el.contains(document.elementFromPoint(r.x+10,r.y+10));
    });
    assert.ok(await inView(),"comparison actions should remain visible");
    await page.$eval(".readReview",el=>el.scrollTop=el.scrollHeight);
    assert.ok(await inView(),"actions after scrolling");
    assert.equal(await page.$$eval("[data-change-group]",rows=>rows.length),20);
    assert.equal(await page.$(".readDiff"),null);
    assert.match(await page.$eval(".changeList",el=>el.innerText),/600 of 600 records/);
    await page.select("[data-change-kind]","removed");
    await page.waitForFunction(()=>document.querySelectorAll("[data-change-group]").length===1);
    await page.select("[data-change-kind]","all");
    await page.type("[data-change-search]","fleet-600");
    await page.waitForFunction(()=>document.querySelectorAll("[data-change-group]").length===1);
    await click("[data-change-group] summary");
    await wait("[data-change-group] .readDiff");
    assert.match(await page.$eval("[data-change-group]",el=>el.innerText),/host\[600\]/);
    assert.match(await page.$eval(".readDecision",el=>el.innerText),/28,800/);
    assert.ok(await inView(),"decision remains available while inspecting an expanded host");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.select(".appBar [data-language]","ar");
    await wait("html[dir=rtl][data-theme=dark] [data-comparison]");
    assert.ok(await page.$eval(".readDecision",el=>Number(getComputedStyle(el).backgroundColor.match(/\d+/)[0])<100));
    assert.doesNotMatch(await page.$eval("[data-readings]",el=>el.innerText),/No measurement/);
    if(process.env.CAPTURE_THEME)await page.screenshot({path:".local/evidence-theme.png"});
    assert.match(await page.$eval("[data-apply]",el=>el.textContent),/اعتماد القراءة/);
    assert.equal(await page.$eval("[data-change-search]",el=>el.value),"fleet-600");
    assert.ok(await inView(),"Arabic decision should remain visible");
    assert.match(await page.$eval(".readDecision",el=>el.innerText),/٢٨٬٨٠٠/);
    assert.match(await page.$eval("[data-evidence] tbody",el=>el.textContent),/[٠-٩]/);
    await page.select(".appBar [data-language]","en");
    await click("[data-apply]");
    await wait(".readReview [role=alert]");
    assert.ok(await page.$("[data-apply]"),"retain comparison on lost approval reply");
    await click("[data-apply]");
    await wait("[data-apply]:enabled");
    assert.equal(writes.apply.length,2);
    assert.deepEqual(writes.apply[1],writes.apply[0]);
    assert.equal(writes.apply[0].body.comparison_id,"preview");
    await click("[data-apply]");
    await wait("[data-applied]");
    assert.deepEqual(writes.apply[2],writes.apply[0]);
    assert.match(await page.$eval("[data-reading-guide]",e=>e.innerText),/inventory/i);
    assert.match(await page.$eval("[data-assets-link]",e=>e.href),/period=/);
    assert.equal(await page.$("[data-findings-link]"),null);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval("[data-reading-guide]",e=>e.innerText),/الأصول/);
    await page.select(".appBar [data-language]","en");
    await click("[data-reread]");
    await wait("[data-profile-choice]");
    assert.equal(new URL(page.url()).searchParams.get("batch"),batch.id);
    assert.equal(uploads,0);
    // A different source must keep its reading-scoped findings link after reload.
    firstFile.media_type="application/x-ndjson";
    await page.reload();
    await wait("[data-findings-link]");
    const destination=new URL(await page.$eval("[data-findings-link]",e=>e.href));
    assert.equal(destination.searchParams.get("reading_id"),"report");
    assert.equal(destination.searchParams.get("case"),id);
    assert.equal(destination.searchParams.get("period"),period);
    await wait("[data-observation]");
    withdrawn=true;
    await click("[data-obs-next]");
    await wait("[data-obs-error]");
    assert.equal(await page.$("[data-observation]"),null);
    withdrawn=false;
    firstFile.media_type="application/xml";
    overflow=true;
    await page.reload();
    await wait("[data-reading-state=failed]");
    assert.match(await page.$eval(".readIssues",el=>el.innerText),/each host and each port/i);
    assert.equal(await page.$("[data-compare]"),null);
    await click("[data-reread]");
    await wait("[data-profile-choice]");
    await page.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.value==="v-nmap",{timeout:3000});
    assert.match(await page.$eval("[data-profile-choice] option:checked",el=>el.textContent),/Hosts and services/);
    assert.equal(writes.readings.length,2);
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
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".composer",el=>el.innerText),/اسم المهمة/);
    assert.equal(await page.$eval("[name=task-name]",el=>el.value),draft);
    assert.equal(await page.$$eval("[data-row]",rows=>rows.length),2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/composer-ar.png"});
    await page.select(".appBar [data-language]","en");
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
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval("[data-browse-receipts]",el=>el.textContent),/رفع.*XML.*اختيار/);
    await click("[data-test-files]");
    assert.equal(uploads,0);
    await click("[data-accept-files]");
    await wait("dialog[open] [role=status]");
    await page.waitForFunction(()=>!document.querySelector("[data-accept-files]").disabled);
    const failure=()=>page.$eval("dialog[open] [role=status]",e=>e.innerText);
    assert.match(await failure(),/الملفات المؤكدة.*0/);
    assert.doesNotMatch(await failure(),/confirmed|Retry|connection|response/);
    await page.keyboard.press("Escape");
    await page.select(".appBar [data-language]","en");
    await click("[data-test-files]");
    assert.match(await failure(),/Confirmed files 0/);
    await click("[data-accept-files]");
    await wait("[data-linked-receipt]");
    assert.equal(sampleBatches,1);
    assert.ok(uploadKeys[0]&&uploadKeys.length===2&&uploadKeys[0]===uploadKeys[1]);
    assert.equal(uploads,1);
    await click("[data-prepare-all]");
    await wait("[data-copy-state=verified]");
    assert.equal(copies,1);
    assert.doesNotMatch(await page.$eval(".evSource",el=>el.innerText),/Invalid Date/);
    const fileDraft=await page.$eval("[name=task-name]",el=>el.value);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".cMode",el=>el.innerText),/في الطابور/);
    assert.match(await page.$eval("[data-copy-state]",el=>el.innerText),/تم التحقق/);
    assert.equal(await page.$eval("[name=task-name]",el=>el.value),fileDraft);
    assert.equal(await page.$$eval("[data-row]",rows=>rows.length),2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/composer-files-ar.png"});
    await page.select(".appBar [data-language]","en");
    await click("[data-save-task]");
    await wait("[data-preflight]");
    assert.ok(task.rows.every(row=>row.inputs[0].receipt_id==="file"));
    await click('[aria-label="File readers sections"]');
    await click('.railChildren a[href="/integrations/csv"]');
    const csvLink=await page.waitForFunction(()=>document.querySelector('[download="office.csv"]')?.href,{timeout:9000});
    assert.match(decodeURIComponent(await csvLink.jsonValue()),/address,status/);
    await click('.railChildren a[href="/integrations/nuclei"]');
    await wait('[download="office.jsonl"]');
    assert.equal(await page.$("[data-import-profile]"),null);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".readerUI .kitTools",el=>el.innerText),/رفع النتائج/);
    assert.equal(await page.$("[data-import-profile]"),null);
    assert.equal(await page.$eval("[data-upload-guide]",el=>el.getAttribute("href")),"/engagements");
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/reader-analyst-ar.png"});
    await page.select(".appBar [data-language]","en");
    role="manager";
    await open("/workspace?case="+id+"&period="+period);
    await wait(".wDesk .wEmpty");
    await page.select(".appBar [data-language]","ar");
    for(const reload of [false,true]){
      if(reload)await page.reload();
      await wait(".wDesk .wEmpty");
      const labels=await page.$eval(".wDesk",el=>[el.innerText,...Array.from(
        el.querySelectorAll("[placeholder],[title],[aria-label]"),n=>[n.title,n.placeholder,n.ariaLabel].join(" "))].join(" "));
      assert.doesNotMatch(labels.replaceAll("Office systems assessment",""),/[A-Za-z]{2,}/);
      assert.match(labels,/مساحة العمليات/);
    }
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/workspace-empty-ar.png"});
    await wait(".wEmpty a[href^='/composer']");
    await open("/components");
    await wait(".cpCapacity");
    assert.match(await page.$eval(".cpCapacity",el=>el.innerText),/90 ثانية/);
    await page.select(".appBar [data-language]","en");
    await open("/integrations/nuclei");
    await wait("[data-import-profile]");
    assert.match(await page.$eval(".kitTools",el=>el.textContent),/nuclei.json.*64 KiB/);
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/reader-entry.png"});
    await click("[data-import-profile]");
    const existing=await wait(".kitImport input");
    assert.equal(new URL(page.url()).searchParams.get("revision"),"next");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".kitImport",el=>el.innerText),/تحميل إعدادات القارئ/);
    await existing.uploadFile(".local/reader-kit/profiles/nuclei.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("حُمّلت الإعدادات"),{timeout:4000});
    if(process.env.CAPTURE_ENTRY)await page.screenshot({path:".local/reader-editor-ar.png"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1));
    const settings=()=>page.$$eval(".readerUI form select",els=>els.map(el=>el.value));
    const values=await settings();
    assert.ok(values.includes("partial_review"));
    assert.equal(await page.$eval(".kitImport [data-loaded-file]",el=>el.textContent),"nuclei.json");
    await existing.uploadFile(".local/reader-kit/profiles/nmap.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("لم تتغير الإعدادات"),{timeout:4000});
    assert.equal(await page.$eval(".kitImport [data-loaded-file]",el=>el.textContent),"nuclei.json");
    assert.deepEqual(await settings(),values);
    await existing.uploadFile(".local/reader-kit/profiles/nuclei.json");
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("حُمّلت الإعدادات"),{timeout:4000});
    await page.select(".appBar [data-language]","en");
    assert.deepEqual(await settings(),values);
    await page.waitForFunction(()=>document.querySelector(".kitImport [role=status]")?.textContent.includes("Settings loaded"));
    await open("/integrations/nmap");
    await wait("[data-import-profile]");
    assert.equal(await page.$("[data-register-native]"),null);
    emptyLibrary=true;
    await page.reload();
    await click("[data-register-native]");
    await wait("dialog[open] [name=publish_reason]");
    assert.equal(await page.$eval("dialog[open] [name=publish_reason]",el=>el.required),true);
    await page.keyboard.press("Escape");
    emptyLibrary=false;await page.reload();await wait("[data-import-profile]");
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
    console.log("PASS independent native batches, file retry, role checks, outcomes, 28,800 fields grouped, filtered and searched, lost copy and reading replies replayed, first upload pinned to new batch, incompatible files rejected, transient session recovery, confirmed sign-out, reader setup, sidebar, two training rows, verified shared copy and profile import");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
