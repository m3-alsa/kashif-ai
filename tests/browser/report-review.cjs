// A transport double races a stale edit against a newer server revision. No customer data.
const assert=require("node:assert/strict"),puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],calls=[],history=[];
    const row={id:"r",reference:"K-01",decision_id:"d",snapshot_id:"s",version:1,correction_id:null};
    const version={id:"v",snapshot_id:"s",number:1,state:"accepted",sha256:"a".repeat(64)};
    let editor={version:1,working_text:"Original",document:{schema:1,snapshot_id:"s",sections:[{id:"summary",kind:"summary"}]},
      recommendations:[],correction_id:null,assistant:{ready:false,enabled:false}};
    let role="reviewer",issued=false;
    const of=items=>({items,total:items.length,next_cursor:null});
    const start=()=>process.env.WEB_ORIGIN+"/reports?case=one&period="+role;
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const url=new URL(r.url()),path=url.pathname.slice(8);
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const reply=(data,status=200)=>r.respond({status,contentType:"application/json",body:JSON.stringify(data)});
      if(path==="reports/r/review-notes"){
        if(role!=="reviewer")errors.push("note leak");
        if(r.method()==="POST"){
          assert.equal(+r.headers()["x-expected-version"],editor.version);
          const entry={...JSON.parse(r.postData()),id:"n"+history.length,author:"Salma",report_version:editor.version,
            created_at:"2026-12-24T10:00:00Z",section_id:"summary"};
          history.unshift(entry);return reply(entry);
        }
        return reply(of(history));
      }
      if(path==="reports/r/editor"&&r.method()==="PUT"){
        calls.push(JSON.parse(r.postData()));
        if(calls.length===1){
          editor={...editor,version:2,working_text:"Newer server summary"};
          return reply({code:"version_conflict",message:"stale",version:2},409);
        }
        assert.equal(+r.headers()["x-expected-version"],2);
        editor={...editor,...calls.at(-1),version:3};
      }
      const routes={
        "auth/session":{user:{role,display_name:"Salma"},period_id:role},"auth/csrf":{csrf_token:"test"},
        "engagements/one":{id:"one",period_id:role,client_name:"Cedar",reference:"E07",name:"Annual"},
        "engagements/one/reports":of([{...row,current_id:issued?"e2":null}]),"engagements/one/submissions":of([version]),
        "submissions/v":{submission:version,summary:"Scope",gaps:[],overview:{findings:1,occurrences:1,assets:1,services:1,relations:0,
          receipts:[],operations:[],tasks:[],attempts:[],scope:{limits:[],exclusions:[]}}},
        "submissions/v/items":of([{item_id:"i",title:"Access",values:[{key:"severity",value:"medium"}],evidence:[]}]),
        "reports/r/editor":editor,
        "reports/r/versions":of([1,2].map(i=>({id:"e"+i,revision:i,sha256:String(i).repeat(64),issued_at:"2026-12-24T10:00:00Z",
          replaced_at:i===1?"2026-12-25T10:00:00Z":null,changes:i===2?[{kind:"summary",position:1,state:"changed"}]:undefined})))
      };
      return reply(routes[path]??of([]));
    });
    await page.setViewport({width:1280,height:720});
    const click=s=>page.locator(s).setTimeout(8000).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:8000});
    await page.goto(start());
    await click("[data-review-notes]");
    await page.type("[data-review-body]","Private note");
    await click("[data-review-comment]");
    await click("[data-review-resolve]");
    await page.type("[data-review-body]","Done");
    await click("[data-review-decision]");
    await wait("[data-reviewed]");
    assert.equal(history[0].parent_id,history[1].id);
    await click("[data-close-review]");
    await page.type("[data-report-text]"," local");
    await click("[data-save-report]");
    await wait("[data-compare-drafts]");
    assert.match(await page.$eval("[data-compare-drafts]",el=>el.textContent),/Newer server summary/);
    await click("[data-keep-local]");
    await wait("[data-save-report]:enabled");
    await new Promise(resolve=>setTimeout(resolve,4800));
    assert.equal(calls.length,1,"silent overwrite");
    await click("[data-save-report]");
    await wait("[data-preview-report]:enabled");
    assert.equal(calls.length,2);
    assert.ok(editor.working_text.includes("local"));
    assert.ok(!JSON.stringify(calls).includes("Private note"));
    assert.equal(history[0].action,"keep_local");
    issued=true;
    await page.goto(start());
    await click("[data-edition-changes]");
    await wait("[data-section-change]");
    role="manager";
    await page.goto(start());
    await wait("[data-report-status]");
    assert.equal(await page.$("[data-review-notes],[data-edition-changes]"),null);
    assert.deepEqual(errors,[]);
    console.log("P05 · notes, resolution, stale draft, manual save and reviewer-only changes OK");
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
