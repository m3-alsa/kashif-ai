// Laptop-only, intercepted requests. No live record is modified.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const id=n=>String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],writes=[];
    page.on("pageerror",e=>errors.push(e.message));
    const root="engagements/"+id(99), period=id(98);
    const start=process.env.WEB_ORIGIN+"/findings?case="+id(99)+"&period="+period;
    const rows=["Account policy","Account review","Billing","Portal","Order history"].map((title,i)=>({
      id:id(1+i),asset_id:id(i<=1?42:42+i),version:1,title,verdict:"pending",severity:i?"medium":"high"
    }));
    const of=items=>({items,total:items.length,next_cursor:null});
    const matches=[],decisions=[];
    let role="analyst";
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const path=url.pathname.slice(8);
      const row=rows[0],linked=matches[0]?.after.linked;
      const body={
        "auth/session":{user:{role,display_name:"Case analyst"},period_id:id(90)},
        "auth/csrf":{csrf_token:"fixture"},
        "knowledge/revisions":of([{id:id(100),external_key:"CVE-2026-1000",revision:2,source:"KEV",
          action:"publish",values:[{key:"product",value:"Service"}]}]),
        [root]:{id:id(99),name:"Annual review",reference:"E07",client_name:"Cedar Trading",period_id:period},
        [root+"/findings"]:of(rows.filter((x,i)=>i!==1||!linked)),
        [root+"/summary"]:{rows:6,unique_findings:linked?4:5,confirmed:decisions.length,partial:false},
        ["findings/"+id(1)]:row,["findings/"+id(1)+"/matches"]:of(matches),
        ["findings/"+id(1)+"/decisions"]:of(decisions),
        ["findings/"+id(1)+"/occurrences"]:of([{id:id(25),batch_id:id(24),
          observed_at:"2026-11-03T10:00:00Z",sources:[{observation_id:id(51),field:"info.name",
          receipt_id:id(22),reading_id:id(23),locator:"line 1 / info.name"}]}])
      };
      let data=body[path]||of([]);
      if(r.method()==="POST"){
        const input=JSON.parse(r.postData());
        writes.push([input,r.headers()]);
        row.version++;
        if(path.endsWith("/matches")){
          rows[1].version++;
          matches.unshift({id:id(72+matches.length),action:input.action,left_finding_id:id(1),right_finding_id:id(2),
            reason:input.reason,decided_at:"2026-11-03T12:00:00Z",before:{linked:!!linked,left_version:row.version-1,right_version:rows[1].version-1},
            after:{linked:input.action==="merge",left_version:row.version,right_version:rows[1].version}});
          data={id:matches[0].id,version:row.version};
        }else if(path.endsWith("/enrichments")){
          data={id:id(101),version:row.version};
        }else{
          row.verdict=input.verdict;
          decisions.unshift({id:id(70),previous:"pending",verdict:input.verdict,reason:input.reason,revision:2,
            occurrence_id:id(25),sources:[id(51)],actor_id:id(18),decided_at:"2026-11-03T11:00:00Z"});
          data=row;
        }
      }
      r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
    });
    await page.setViewport({width:1366,height:768});
    await page.goto(start);
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:5500});
    const click=s=>page.locator(s).setTimeout(6000).click();
    const submit=async text=>{
      await page.type("[data-reason]",text);
      await click("[data-submit-review]");
      await wait("[data-source]");
    };
    await click("a[data-finding]");
    await wait("[data-mode=verdict]");
    await click("[data-mode=verdict]");
    await wait("[data-verdict]");
    await page.select("[data-verdict]","confirmed");
    assert.equal(await page.$eval("[data-submit-review]",el=>el.disabled),true);
    await submit("Evidence verified");
    assert.equal(writes[0][0].occurrence_id,id(25));
    await click("[data-mode=match]");
    await wait("[data-partner]");
    assert.equal(await page.$$eval("[data-partner] option",o=>o.length),2);
    await page.select("[data-partner]",id(2));
    await page.select("[data-match-action]","merge");
    await submit("Same endpoint and observation");
    assert.equal(writes[1][1]["x-expected-version"],"2");
    assert.equal(writes[1][0].right_version,1);
    await click("[data-mode=history]");
    await wait("[data-undo]");
    assert.match(await page.$eval(".frDetail",e=>e.innerText),/Evidence verified/);
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d081-history.png"});
    await click("[data-undo]");
    await wait("[data-reason]");
    await submit("Restore original evidence");
    assert.equal(writes[2][0].previous_id,id(72));
    assert.equal(writes[2][0].action,"undo");
    assert.equal(new Set(writes.map(w=>w[1]["idempotency-key"])).size,3);
    for(const [width,height] of [[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      await click("[data-mode=history]");
      await wait("[data-history]");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 &&
        document.documentElement.scrollWidth<=innerWidth+1));
      await click("[data-mode=evidence]");
    }
    await click("[data-mode=match]");
    await wait("[data-partner]");
    await page.select("[data-partner]",id(2));
    await page.select("[data-match-action]","merge");
    await submit("Merge after reviewing proof");
    await click("[data-mode=verdict]");
    await wait("[data-verdict]");
    await page.select("[data-verdict]","potential");
    await submit("A later judgement");
    await click("[data-mode=history]");
    await wait("[data-separate]");
    assert.equal(await page.$("[data-undo]"),null);
    assert.equal((await page.$$("[data-separate]")).length,1);
    await click("[data-separate]");
    await submit("Keep the updated verdict while separating");
    assert.equal(writes.at(-1)[0].action,"separate");
    assert.equal(writes.at(-1)[0].right_version,4);
    await click("[data-mode=analysis]");
    await wait("input[name=term]");
    await page.type("input[name=term]","CVE-2026-1000");
    await page.keyboard.press("Enter");
    await wait("[data-reference]");
    await page.select("[data-reference]",id(100));
    await submit("Matching local reference metadata");
    assert.equal(writes.at(-1)[0].revision_id,id(100));
    role="reviewer";
    await page.goto(start);
    await click("a[data-finding]");
    await wait("[data-mode=history]");
    assert.equal(await page.$("[data-mode=verdict]"),null);
    assert.equal(await page.$("[data-mode=match]"),null);
    await click("[data-mode=analysis]");
    assert.equal(await page.$("[data-submit-review]"),null);
    assert.deepEqual(errors,[]);
    console.log("D08.1 laptop verdict, matching, version headers, history, undo and reviewer controls OK");
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
