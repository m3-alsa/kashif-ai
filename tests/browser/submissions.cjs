// Synthetic transport. No user drafts are sent or overwritten.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    let role="analyst",draft,blocked=true;
    const issue={code:"missing_evidence",path:"/evidence",message:"Restore all cited originals and verify their fingerprints."};
    const versions=[],decisions={};
    page.on("pageerror",e=>errors.push(e.message));
    const path="engagements/one", start=process.env.WEB_ORIGIN+"/submissions?case=one&period=analyst";
    const of=items=>({items,total:items.length,next_cursor:null});
    const view={reviewer:"Dana Lee",scope:{limits:["Office"],exclusions:["Guest Wi-Fi"]},
      receipts:[{id:"f1",number:1,original_name:"office.jsonl",sha256:"a".repeat(64)}],
      assets:5,services:12,relations:2,findings:1,occurrences:1,tasks:[{id:"t1",number:3,name:"Review",state:"completed"}],
      operations:[{id:"op1",task_id:"t1",position:2,source:"nuclei",state:"completed"}],
      attempts:[{id:"a1",operation_id:"op1",number:2,outcome:"completed"}]};
    const version={id:"v1",snapshot_id:"s1",number:1,state:"submitted",sha256:"b".repeat(64),submitted_at:"2026-12-24T10:00:00Z"};
    const rows=Array.from({length:50},(_,i)=>({id:"r"+i,title:"Account policy "+(i+1),severity:"medium",verdict:"confirmed"}));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(!u.pathname.startsWith("/api/v1/"))return r.continue();
      const route=u.pathname.slice(8);
      const routes={
        "auth/session":{user:{role,display_name:role==="reviewer"?"Dana Lee":"Office analyst"},period_id:role},
        "auth/csrf":{csrf_token:"test"},
        [path]:{id:"one",period_id:role,client_name:"Cedar Trading",name:"Annual review",reference:"E07"},
        [path+"/draft"]:draft,[path+"/findings"]:of(rows),
        [path+"/submissions"]:of(versions),
        [path+"/preview"]:{version:1,preview_id:"p",issues:blocked?[issue]:[],selected:[rows[0]],overview:view,expires_at:"2026-12-24T10:10:00Z"},
        "submissions/v1":{submission:version,summary:"Verified evidence",gaps:[],blockers:[],overview:view},
        "submissions/v1/items":of([{item_id:"i",occurrence_id:"occ-1",title:"Account policy 1",values:[{key:"verdict",value:"false_positive"},{key:"reference",value:"confirmed"}],
            evidence:[
              {field:"title",locator:"line 1",receipt_id:"f1",reading_id:"reading-1",observation_id:"ob1",attempt_id:"a1",attempt_number:2},
              {field:"name",locator:"line 2",receipt_id:"f1",reading_id:"reading-2",observation_id:"ob2",attempt_id:null,attempt_number:null},
              {field:"name",locator:"line 3",receipt_id:"f1",reading_id:"reading-3",observation_id:"ob3",attempt_id:"a1",attempt_number:9}]}])
      };
      for(const row of versions){
        const id="submissions/"+row.id;
        routes[id]={...routes["submissions/v1"],submission:row,summary:row.summary,can_accept:role==="reviewer"&&row.state==="submitted"};
        routes[id+"/items"]=routes["submissions/v1/items"];
        if(row.number===2){
          const original=routes[id+"/items"].items[0];
          routes[id+"/items"]=of([{...original,evidence:[...original.evidence].reverse()}]);
        }
        routes[id+"/decision"]=decisions[row.id];
      }
      let data=routes[route]??of([]),status=200;
      if(route===path+"/draft"&&r.method()==="PUT"){
        draft={id:"d1",version:1,...JSON.parse(r.postData())};data=draft;
      }else if(route===path+"/draft"&&!draft){data={code:"not_found"};status=404;}
      if(route===path+"/submissions"&&r.method()==="POST"){
        data={...version,summary:draft.summary,id:"v"+(versions.length+1),number:versions.length+1,snapshot_id:"s"+(versions.length+1)};
        versions.unshift(data);
      }
      if(route.endsWith("/decision")&&r.method()==="POST"){
        const payload=JSON.parse(r.postData()),row=versions[0];
        if(payload.snapshot_id!==row.snapshot_id||role!=="reviewer"||row.state!=="submitted")status=409;
        else{
          row.state=payload.accepted?"accepted":"returned";
          data=decisions[row.id]={notes:[],report_reference:payload.accepted?"KAI-42":null,...payload};
        }
      }
      return r.respond({status,contentType:"application/json",body:JSON.stringify(data)});
    });
    const click=s=>page.locator(s).setTimeout(6500).click();
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:6500});
    await page.setViewport({width:1280,height:720});
    await page.goto(start);
    await wait("[data-summary]");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".rvRow",e=>e.textContent),/متوسطة · مؤكدة/);
    await page.select(".appBar [data-language]","en");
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
    assert.equal(await page.$eval("[data-submit-draft]",el=>el.disabled),true);
    await page.select(".appBar [data-language]","ar");
    assert.doesNotMatch(await page.$eval(".rvOverview",el=>el.textContent),/Time unknown/);
    assert.match(await page.$eval(".rvScroll:has([role=alert])",e=>e.textContent),/Account policy 1 · متوسطة · مؤكدة/);
    assert.match(await page.$eval(".rvScroll [role=alert]",e=>e.textContent),/استعد.*البصمات/);
    assert.equal(await page.$eval("[data-summary]",el=>el.value),"Verified evidence");
    assert.equal(versions.length,0);
    await page.select(".appBar [data-language]","en");
    assert.equal(await page.$eval(".rvScroll [role=alert]",e=>e.textContent),issue.message);
    blocked=false;
    await click(".rvActions button:not([data-submit-draft])");
    await click("[data-preview-draft]");
    await wait("[data-submit-draft]:enabled");
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d091-preview.png"});
    await click("[data-submit-draft]");
    await wait("[data-frozen]");
    role="reviewer";
    await page.goto(start.replace("analyst","reviewer"));
    await wait("[data-frozen]");
    assert.equal(await page.$("[data-save-draft]"),null);
    await wait("[data-return]");
    await click(".rvEdit details summary");
    const citations=await page.$$eval(".rvEdit article",rows=>rows.map(el=>el.innerText));
    await page.select(".appBar [data-language]","ar");
    const frozen=await page.$eval("[data-frozen-item]",el=>el.innerText);
    assert.match(frozen,/الحكم · إيجابية كاذبة/);
    assert.match(frozen,/المرجع · confirmed/);
    await page.select(".appBar [data-language]","en");
    assert.match(citations[0],/Attempt 2/);
    assert.match(citations[0],/EV-001.*office.jsonl/);
    assert.match(citations[0],/line 1/);
    assert.match(citations[1],/No linked attempt/);
    assert.match(citations[2],/Attempt link unavailable/);
    assert.doesNotMatch(citations[2],/Attempt [29]/);
    await click("[data-citation] summary");
    assert.match(await page.$eval("[data-citation]",el=>el.innerText),/a{64}/);
    await click("[data-return]");
    assert.equal(await page.$eval("[data-decide]",e=>e.disabled),true);
    await page.type("[data-reason]","Explain the remaining gaps.");
    await page.type("[data-item-note]","Clarify the policy.");
    await page.select(".appBar [data-language]","ar");
    assert.equal(await page.$eval("[data-reason]",e=>e.value),"Explain the remaining gaps.");
    assert.equal(await page.$eval("[data-item-note]",e=>e.value),"Clarify the policy.");
    assert.match(await page.$eval("[data-decide]",e=>e.textContent),/المحلل/);
    assert.doesNotMatch(await page.$eval("[data-frozen]",el=>el.innerText),/\b(submitted|assets|services|relations|findings|occurrences)\b/);
    assert.match(await page.$eval("[data-frozen]",el=>el.innerText),/بانتظار المراجعة/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.select(".appBar [data-language]","en");
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d092-review.png"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    await click("[data-decide]");
    await wait("[data-feedback]");
    assert.deepEqual(decisions.v1.notes,[{item_id:"i",body:"Clarify the policy."}]);
    role="analyst";
    await page.goto(start);
    await wait("[data-feedback]");
    assert.ok((await page.$eval("[data-feedback]",e=>e.textContent)).includes("Clarify the policy."));
    await page.type("[data-summary]"," Additional context");
    await click("[data-save-draft]");
    await wait("[data-preview-draft]:enabled");
    await click("[data-preview-draft]");
    await click("[data-submit-draft]");
    await wait("[data-frozen]");
    role="reviewer";
    await page.goto(start.replace("analyst","reviewer"));
    await click("[data-compare-submission]");
    await wait("[data-changes]");
    assert.match(await page.$eval("[data-changes]",e=>e.textContent),/Previous summary/);
    assert.match(await page.$eval("[data-changes]",e=>e.textContent),/No changes to frozen findings or citations/);
    await click("[data-accept]");
    await click("[data-decide]");
    await wait("[data-report-reference]");
    assert.equal(await page.$eval("[data-report-reference]",e=>e.textContent),"KAI-42");
    assert.equal(await page.$("[data-return]"),null);
    await page.select('[aria-label="Version"]',"v1");
    await wait("[data-feedback]");
    assert.equal(await page.$("[data-accept]"),null);
    await page.goBack();
    await wait("[data-report-reference]");
    for(const [width,height] of [[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 &&
        document.documentElement.scrollWidth<=innerWidth+1));
    }
    await page.goto(start.replace("analyst","reviewer")+"&version=missing");
    await wait("[data-missing-version]");
    assert.equal(await page.$("[data-frozen],[data-report-reference],[data-summary]"),null);
    await click("[data-show-latest]");
    await wait("[data-report-reference]");
    assert.deepEqual(errors,[]);
    console.log("D09.1 laptop guard, saved preview, submission and immutable reviewer view with D09.2 return, correction, accept and history OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
