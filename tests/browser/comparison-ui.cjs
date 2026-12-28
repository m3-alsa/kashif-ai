// Offline UI replay. There is no backend connection, reader import or evidence upload.
// Run from the repository root with CHROME_PATH, NODE_PATH and optionally COMPARISON_DIST.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {createHash}=require("node:crypto");
const puppeteer=require("puppeteer");
const results=require("../../docs/reviews/comparison-generic.json");
const dir=".local/i04-matched";
const digest=buffer=>createHash("sha256").update(buffer).digest("hex");
const pageOf=items=>({items,total:items.length,next_cursor:null});

function dataFor(name){
  const raw=fs.readFileSync("tests/fixtures/comparison/"+name+".csv");
  const recorded=results.samples[name];
  assert.equal(digest(raw),recorded.sha256);
  const lines=raw.toString("utf8").trimEnd().split(/\r?\n/);
  assert.equal(lines.shift(),"Title,Description,Date,Severity,CloudResourceId,References");
  const groups=new Map();
  const values=lines.map((line,i)=>{
    const [title,,date,level,asset_name,id]=line.split(",");
    const severity=level.toLowerCase();
    const row=groups.get(id)??{id,title,asset_name,asset_id:"asset-"+id,severity,source:"mapped_csv",
      verdict:"confirmed",version:1,priority:null,evidence:[]};
    assert.equal(asset_name,row.asset_name);
    row.evidence.push({field:"identifier",locator:"record "+(i+2)+" / References",
      receipt_id:name,reading_id:"read-"+name,observation_id:name+"-"+(i+2),batch_id:name,job_id:"job"});
    groups.set(id,row);
    return [id,severity,date,title];
  });
  assert.deepEqual(values,recorded.last.kashif);
  assert.deepEqual(values,recorded.last.reference);
  return {name,rows:[...groups.values()],count:values.length,sha256:digest(raw),size:raw.length};
}

// Group by fixture reference to exercise navigation, not to benchmark deduplication.
async function transport(page,origin,role,sample,errors){
  const {name,rows,count,sha256,size}=sample;
  const period="period-"+role;
  const batch={id:name,source:"CSV",reference:name+".csv",version:1,completeness:"complete",
    observed_at:"2026-03-01T09:00:00Z"};
  const submission={id:"v1",snapshot_id:"s1",number:1,state:"accepted",sha256:"d".repeat(64)};
  const frozen=rows.map(r=>({item_id:r.id,title:r.title,evidence:r.evidence,
    values:[{key:"severity",value:r.severity},{key:"asset_id",value:r.asset_id}]}));
  let draft={version:1,working_text:"مراجعة الأدلة",recommendations:[]};
  page.on("pageerror",e=>errors.push(e.message));
  await page.setRequestInterception(true);
  page.on("request",request=>{
    const url=new URL(request.url());
    if(url.origin!==origin)return request.abort();
    if(!url.pathname.startsWith("/api/v1/"))return request.continue();
    const route=url.pathname.slice(8);
    const level=url.searchParams.get("severity"),shown=rows.filter(r=>!level||r.severity===level);
    if(request.method()!=="GET"){
      if(role==="reviewer"&&route==="reports/r1/editor"&&request.method()==="PUT")
        draft={...JSON.parse(request.postData()),version:draft.version+1};
      else errors.push(request.method()+" "+route);
    }
    const routes={
      "auth/session":{user:{role,display_name:"I04"},period_id:period},"auth/csrf":{csrf_token:"fixture"},
      "engagements/one":{id:"one",period_id:period,status:"active",reference:"I04",name:name+".csv",client_name:"Lab"},
      "engagements/one/batches":pageOf([batch]),"engagements/one/findings":pageOf(shown),
      "engagements/one/summary":{unique_findings:shown.length,rows:shown.reduce((n,r)=>n+r.evidence.length,0),
        confirmed:shown.length,partial:false},
      "engagements/one/submissions":pageOf([submission]),
      "engagements/one/reports":pageOf([{id:"r1",reference:"I04-"+name,version:1,decision_id:"d1",snapshot_id:"s1",current_id:null}]),
      "submissions/v1/items":pageOf(frozen),
      "submissions/v1":{submission,summary:"I04",gaps:[],overview:{findings:rows.length,occurrences:count,
        assets:rows.length,services:0,relations:0,operations:[],tasks:[],attempts:[],scope:{limits:["Lab"],exclusions:[]},
        receipts:[{id:name,number:1,original_name:name+".csv",size_bytes:size,sha256}]}},
      "reports/r1/editor":{...draft,client:"Lab",case:"I04",period:"2026",
        inventory:rows.map(row=>({id:row.asset_id,name:row.asset_name,services:[]}))}
    };
    for(const row of rows){
      routes["findings/"+row.id]=row;
      routes["findings/"+row.id+"/occurrences"]=pageOf([{id:"occ-"+row.id,batch_id:name,
        observed_at:batch.observed_at,sources:row.evidence}]);
    }
    return request.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[route]??pageOf([]))});
  });
  return {url:origin+(role==="analyst"?"/findings":"/reports")+"?case=one&period="+period,draft:()=>draft};
}

async function walk(browser,origin,sample,role){
  const page=await browser.newPage();
  const result={role,sample:sample.name,sha256:sample.sha256,steps:[],errors:[],passed:false};
  const wait=s=>page.waitForSelector(s,{visible:true});
  const click=async s=>{await wait(s);await page.click(s);};
  const shot=async suffix=>page.screenshot({path:dir+"/"+sample.name+"-"+suffix+".png"});
  async function step(action,fn){
    const start=performance.now();
    try{await fn();}
    finally{result.steps.push({action,ms:Math.round(performance.now()-start)});}
  }
  try{
    await page.setViewport({width:1366,height:850});
    page.setDefaultTimeout(10000);
    const {url,draft}=await transport(page,origin,role,sample,result.errors);
    await page.goto(url);
    const ready=role==="analyst"?"[data-finding]":"[data-open-document]";
    await wait(ready);
    await page.select(".appBar [data-language]","ar");
    await wait('html[dir="rtl"]');
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    if(role==="analyst"){
      const expected=sample.rows.filter(row=>row.severity==="high");
      const ids=()=>page.$$eval("[data-finding]",els=>els.map(el=>el.dataset.finding));
      const picker="[data-page-size]";
      await step("filter high",async()=>{
        await click(".rgStats [data-level=high]");
        await wait(".rgStats [data-level=high][aria-pressed=true]");
        await page.waitForFunction(n=>document.querySelectorAll("[data-finding]").length===n,{},expected.length);
        assert.deepEqual(await ids(),expected.map(r=>r.id));
      });
      await step("choose 25",async()=>{
        await page.select(picker,"25");
        await page.waitForFunction(()=>new URL(location.href).searchParams.get("rows")==="25");
      });
      const before=page.url();
      for(const row of expected){
        const selector='[data-finding="'+row.id+'"]';
        await step("open "+row.id,async()=>{
          const actual=await page.$eval(selector,el=>el.closest("tr").querySelector('[data-col="asset_name"] bdi').textContent);
          assert.equal(actual,row.asset_name);
          await click(selector);
          await wait(".frDetail [data-source]");
          assert.equal(new URL(page.url()).searchParams.get("finding"),row.id);
          assert.equal(await page.$eval(".frDetail h2 bdi",el=>el.textContent),row.title);
          assert.deepEqual(await page.$$eval("[data-source] code",els=>els.map(el=>el.textContent)),row.evidence.map(s=>s.locator));
          assert.equal(new URL(await page.$eval('.frDetail a[href*="/assets?"]',e=>e.href)).searchParams.get("asset"),row.asset_id);
        });
        await step("back "+row.id,async()=>{
          await page.goBack();
          await wait(".frSplit[data-expanded=false]");
          await page.waitForFunction(id=>document.activeElement?.dataset.finding===id,{},row.id);
          assert.equal(page.url(),before);
          assert.equal(new URL(page.url()).searchParams.get("severity"),"high");
          assert.equal(await page.$eval(picker,el=>el.value),"25");
          assert.deepEqual(await ids(),expected.map(r=>r.id));
        });
      }
      result.restored=expected.map(row=>[row.id,row.asset_name,row.evidence.length]);
      if(sample.name==="a1")await shot("analyst");
    }else{
      const current="[data-document-id][data-active=true]";
      const [first,second]=sample.rows;
      await step("open document",()=>click("[data-open-document]"));
      await step("evidence section",()=>click("[data-part=evidence]"));
      await step("only "+first.id,()=>click("[data-item-only]"));
      await step("include "+second.id,async()=>{
        await click('[data-item-choice="'+second.id+'"]');
        await page.waitForFunction(()=>document.querySelectorAll("[data-active=true] [data-cited]").length===3);
      });
      await step("apply",()=>click("[data-apply-document]"));
      await step("save",async()=>{
        await click("[data-save-report]");
        await wait("[data-preview-report]:enabled");
        assert.deepEqual(draft().document.sections.find(s=>s.kind==="evidence").item_ids,[first.id,second.id]);
      });
      await step("reopen report",async()=>{await page.goto(url);await wait(ready);});
      await step("open saved document",()=>click("[data-open-document]"));
      await step("inspect evidence",async()=>{
        await click("[data-part=evidence]");
        await wait(current+" [data-cited]");
        for(const row of [first,second]){
          const part=current+' [data-row-ref="'+row.id+'"]';
          assert.ok((await page.$eval(part,el=>el.textContent)).includes(row.title));
          assert.deepEqual(await page.$$eval(part+" [data-cited]",els=>els.map(e=>e.dataset.cited)),row.evidence.map(s=>s.observation_id));
          const citations=await page.$$eval(part+" [data-cited]",els=>els.map(e=>e.textContent));
          assert.ok(citations.every((text,i)=>text.includes(sample.name+".csv")&&text.includes(row.evidence[i].locator)));
        }
        assert.equal(await page.$(current+' [data-row-ref="'+sample.rows[2].id+'"]'),null);
      });
      result.citations=[first,second].map(r=>[r.id,r.evidence.map(e=>e.locator)]);
      if(sample.name==="a1")await shot("reviewer");
    }
    result.passed=!result.errors.length;
  }catch(e){
    result.errors.push(e.stack.split("\n").slice(0,4).join("\n"));
    await shot(role+"-failure").catch(()=>{});
  }finally{await page.close();}
  result.duration_ms=result.steps.reduce((sum,s)=>sum+s.ms,0);
  return result;
}

async function main(){
  const samples=["a1","a2","b1","b2"].map(dataFor);
  const dist=fs.realpathSync(process.env.COMPARISON_DIST||"apps/web/dist");
  const index=fs.readFileSync(path.join(dist,"index.html"),"utf8");
  const js=index.match(/src="\/(assets\/index-[A-Za-z0-9_-]+\.js)"/)[1];
  const report={date:new Date().toISOString(),entry:js,sha256:digest(fs.readFileSync(path.join(dist,js))),runs:[]};
  if(process.argv.includes("--check")){console.log(report.entry,samples.map(s=>[s.name,s.count,s.rows.length]));return;}
  fs.mkdirSync(dir,{recursive:true});
  const types={".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",
    ".woff2":"font/woff2",".ico":"image/x-icon"};
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,"http://127.0.0.1");
    if(["/reports","/findings"].includes(url.pathname)){res.setHeader("Content-Type","text/html");return res.end(index);}
    const type=types[path.extname(url.pathname)],file=path.join(dist,url.pathname);
    if(!type||!/^\/(assets\/)?[a-zA-Z0-9_.-]+$/.test(url.pathname)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
    res.setHeader("Content-Type",type);
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const origin="http://127.0.0.1:"+server.address().port;
  let browser;
  try{
    browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH,headless:true,args:["--disable-background-networking","--disable-sync"]});
    report.browser=await browser.version();
    for(const sample of samples){
      for(const role of sample.count===4?["analyst","reviewer"]:["analyst"]){
        const result=await walk(browser,origin,sample,role);
        report.runs.push(result);
        fs.writeFileSync(dir+"/ui.json",JSON.stringify(report,null,2)+"\n");
        console.log(sample.name,role,result.passed,result.duration_ms,result.errors);
        if(!result.passed){process.exitCode=1;return;}
      }
    }
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
