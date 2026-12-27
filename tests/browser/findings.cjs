// Laptop-only interaction checks. HTTP fixtures cannot write to the development database.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const id = n => String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
const period=id(98), root="engagements/"+id(99);
const levels=["high","medium","critical","low","info","unknown"];
const titles=["Certificate review","Access policy variance","Unsupported software","Cookie policy review","Version disclosure","Missing classification"];
const items=Array.from({length:58},(_,i)=>({id:id(i+1),title:"Office review · "+titles[i%6]+" · "+(i+1),
  severity:levels[i%6],verdict:i%4===0?"confirmed":"pending",asset_id:id(402+i),priority:null}));
const batches=[0,1].map(i=>({id:id(201+i),source:"Office",reference:"Office review",
  observed_at:"2026-11-0"+(i+1)+"T10:00:00Z",version:2,completeness:"complete"}));
const pageOf=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(), errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    let writes=0, moved=false, updates=0, contextReads=0, interrupted=false;
    const requests=[];
    let staleOnce=true;
    let views={version:0,views:[]},denied=false;
    const exportsSent=[];
    let badDigest=true;
    const bytes=Buffer.from('"Finding"\r\n"Example"\r\n');
    const fileHash=require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    async function fixture(tab){
      await tab.setRequestInterception(true);
      tab.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const path=url.pathname.slice(8);
      if(path.startsWith(root+"/finding-exports")){
        const body=JSON.parse(r.postData());
        exportsSent.push(body);
        if(path.endsWith("/file"))return r.respond({status:200,contentType:"text/csv",body:bytes});
        return r.respond({status:200,contentType:"application/json",body:JSON.stringify({ticket:"one",count:1,digest:badDigest?"0".repeat(64):fileHash})});
      }
      if(path===root+"/finding-views"){
        if(r.method()==="PUT"){
          const incoming=JSON.parse(r.postData());
          if(r.headers()["x-expected-version"]!==String(views.version))
            return r.respond({status:409,contentType:"application/json",body:JSON.stringify({code:"version_conflict"})});
          views={version:views.version+1,views:incoming.views};
        }
        return r.respond({status:200,contentType:"application/json",body:JSON.stringify(views)});
      }
      if(denied&&path.startsWith(root))return r.respond({status:403,contentType:"application/json",body:JSON.stringify({code:"forbidden"})});
      if(path===root){
        contextReads++;
        if(interrupted)return r.respond({status:503,contentType:"application/json",body:"{}"});
      }
      if(moved&&path.startsWith(root)){
        return r.respond({status:403,contentType:"application/json",body:JSON.stringify({code:"forbidden"})});
      }
      const sources=[1,2].flatMap(n=>["info.severity","matched-at","template-id"].map(field=>({
        field,locator:"line "+n+" / "+field,receipt_id:id(300+n),observation_id:id(400+n),
        reading_id:id(500+n),batch_id:id(201),job_id:id(600+n),attempt_number:null
      })));
      const windowId=url.searchParams.get("batch_id");
      const visible=windowId===id(201)?items.slice(0,2):windowId===id(202)?
        [{...items[0],severity:"medium"},items[2]]:
        items.filter(x=>!url.searchParams.has("q")||x.title.toLowerCase().includes(url.searchParams.get("q")))
          .filter(x=>!url.searchParams.has("verdict")||x.verdict===url.searchParams.get("verdict"))
          .filter(x=>!url.searchParams.get("severity")||x.severity===url.searchParams.get("severity"));
      const receipt={id:id(301),batch_id:id(201),number:1,original_name:"office.jsonl",
        media_type:"application/x-ndjson",size_bytes:110,sha256:"aa".repeat(32),received_at:batches[0].observed_at};
      const body={
        ["batches/"+id(201)+"/receipts"]:pageOf([receipt]),
        ["receipts/"+receipt.id]:receipt,
        ["receipts/"+receipt.id+"/readings"]:pageOf([{id:id(501),receipt_id:receipt.id,applied:true,
          context_id:id(620),state:"complete",started_at:receipt.received_at,count:1,issues:[],reader_release:"fixture"}]),
        "auth/session":{user:{role:"analyst",display_name:"Case analyst"},period_id:id(90)},
        "auth/csrf":{csrf_token:"fixture"},
        [root]:{id:id(99),name:"Annual review",reference:"ENG-01",client_name:"Cedar Trading",period_id:period},
        [root+"/batches"]:pageOf(batches),
        [root+"/findings"]:pageOf(visible),
        [root+"/summary"]:{rows:visible.length>40?visible.length+31+updates:visible.length,unique_findings:visible.length,
          confirmed:visible.filter(row=>row.verdict==="confirmed").length,partial:true,
          review_readings:[{id:id(992),batch_id:id(201),receipt_id:id(991),number:3,state:"partial",count:129},
            {id:id(994),batch_id:id(202),receipt_id:id(993),number:5,state:"complete",count:112}]},
      };
      let data=body[path]||pageOf([]);
      if(path===root+"/findings"&&url.searchParams.get("q")==="window"){
        const order=url.searchParams.get("order");
        const size=Number(url.searchParams.get("limit"));
        const start=Number(url.searchParams.get("cursor")||0);
        requests.push({order,size,start});
        if(start===100&&staleOnce){
          staleOnce=false;
          return r.respond({status:400,contentType:"application/json",body:JSON.stringify({code:"invalid_cursor",message:"Changed"})});
        }
        const sorted=order==="severity,-title"?[...visible].sort((a,b)=>b.title.localeCompare(a.title)):visible;
        data={items:sorted.slice(start,start+size),total:sorted.length,
          next_cursor:start+size<sorted.length?String(start+size):null};
      }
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
    }
    await fixture(page);
    const start=(process.env.WEB_ORIGIN||"http://127.0.0.1:4174")+"/findings?case="+id(99)+"&period="+period;
    if(process.env.COLUMNS_ONLY){
      await require("./table-columns.cjs")(page,start);
      assert.deepEqual(errors,[]);
      return;
    }
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:6000});
    const click=s=>page.locator(s).setTimeout(5500).click();
    if(process.env.EXPORT_ONLY){
      await page.setViewport({width:1366,height:850});
      await page.goto(start+"&rows=10");
      await wait("[data-finding]");
      await click("[data-pick-row]");
      assert.ok(await page.$("[data-export-open]"),"no export editor");
      await click("[data-export-open]");
      await page.select("[data-export-format]","xlsx");
      await click("[data-export-none]");
      await click('[data-export-column="title"]');
      await page.evaluate(()=>{HTMLAnchorElement.prototype.click=function(){window.saved=this.download;};});
      await click("[data-export-save]");
      await wait(".exportDialog [role=alert]");
      assert.equal(await page.evaluate(()=>window.saved),undefined);
      badDigest=false;
      exportsSent.length=0;
      await click("[data-export-save]");
      await page.waitForFunction(()=>window.saved==="findings.xlsx",{timeout:12000});
      assert.equal(exportsSent.length,2);
      assert.deepEqual(exportsSent[0].columns,["title"]);
      assert.equal(exportsSent[0].mask,"1"+"0".repeat(57));
      assert.equal(exportsSent[0].format,"xlsx");
      assert.deepEqual(exportsSent[1],{...exportsSent[0],ticket:"one"});
      assert.deepEqual(errors,[]);
      console.log("T05: selected column and row, XLSX choice, receipt and file hash OK");
      return;
    }
    if(process.env.VIEWS_ONLY){
      await page.setViewport({width:1366,height:850});
      await page.goto(start+"&verdict=pending&rows=10");
      await wait("[data-finding]");
      assert.ok(await page.$("[data-views]"),"missing saved views");
      await click("[data-views]");
      await wait("[data-view-name]");
      await page.type("[data-view-name]","My view");
      await click("[data-save-view]");
      await wait("[data-apply-view]");
      assert.equal(views.version,1);
      assert.equal(views.views[0].filters,"verdict=pending");
      // A different tab published a revision since this editor loaded.
      views.version++;
      await page.type("[data-view-name]","Conflicting view");
      await click("[data-save-view]");
      await wait(".savedViews [role=alert]");
      assert.equal(views.views.length,1);
      await page.goto(start);
      await wait("[data-finding]");
      await click("[data-views]");
      await click("[data-apply-view]");
      await page.waitForFunction(()=>document.querySelectorAll("[data-finding]").length===10);
      await click("[data-pick-row]");
      await wait('[data-picked="1"]');
      await click("[data-pick-page]");
      await wait('[data-picked="10"]');
      await click('[data-page="2"]');
      await wait('[data-page="2"][aria-current="page"]');
      assert.equal((await page.$$("[data-pick-row]:checked")).length,0);
      assert.ok(await page.$('[data-picked="10"]'));
      await click("[data-pick-all]");
      await wait('[data-picked="43"]');
      await click("[data-clear-picked]");
      await click("[data-pick-row]");
      await click("[data-bookmark-picked]");
      await wait('[data-quick="bookmarked"] small');
      await page.waitForFunction(()=>document.querySelector('[data-quick="bookmarked"] small')?.textContent==="1");
      await click("[data-pick-page]");
      await wait('[data-picked="10"]');
      denied=true;
      await click("[data-bookmark-picked]");
      await page.waitForFunction(()=>!document.querySelector("[data-picked]")&&!document.querySelector("[data-finding]"));
      assert.deepEqual(errors,[]);
      console.log("T04: saved filter, page vs all, authorized bookmark, denial clears selection OK");
      return;
    }
    async function fits(){
      const bounds=await page.evaluate(()=>[document.documentElement.scrollHeight-innerHeight,document.documentElement.scrollWidth-innerWidth]);
      assert.ok(bounds.every(n=>n<=1),"page overflow "+bounds);
    }
    await page.setViewport({width:1366,height:768});
    const records=items.splice(0);
    await page.goto(start);
    await wait(".frEmpty");
    const links=await page.$$eval("[data-reading-review]",nodes=>nodes.map(el=>el.href));
    assert.equal(links.length,2);
    const target=new URL(links[0]);
    assert.equal(target.pathname,"/files");
    assert.deepEqual(Object.fromEntries(target.searchParams),{case:id(99),period,batch:id(201),receipt:id(991),reading:id(992)});
    assert.match(await page.$eval("[data-reading-review]",el=>el.innerText),/129/);
    assert.ok(await page.$("[data-review-evidence]"));
    assert.equal(new URL(await page.$eval("[data-review-evidence]",el=>el.href)).searchParams.get("period"),period);
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval(".frEmpty",el=>el.innerText),/اعتماد/);
    assert.match(await page.$eval("[data-reading-review]",el=>el.innerText),/جزئية/);
    assert.ok(await page.$eval("[data-reading-review]",el=>el.getBoundingClientRect().bottom<=innerHeight));
    await page.select(".appBar [data-language]","en");
    await wait("html[data-theme=dark] .frEmpty");
    await click("[data-theme-toggle]");
    await wait("html[data-theme=light] .frEmpty");
    await click("[data-theme-toggle]");
    await wait("html[data-theme=dark] .frEmpty");
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/reading-queue.png"});
    await click("[data-theme-toggle]");
    await wait("html[data-theme=light] .frEmpty");
    assert.ok(await page.$eval(".rg .frList",el=>Number(getComputedStyle(el).backgroundColor.match(/\d+/)[0])>200));
    await click("[data-theme-toggle]");
    // A size change must retain the selected identity and query, even across a partial last page.
    const large=Array.from({length:257},(_,i)=>({...records[1],id:id(i+1000),title:"Window "+i}));
    items.push(...large,{...large[0],id:id(1800),verdict:"confirmed"},records[1]);
    const scoped=start+"&q=window&verdict=pending";
    await page.goto(scoped+"&page=3");
    await wait("[data-finding]");
    const picker="[data-page-size]";
    const visibleIds=()=>page.$$eval("[data-finding]",links=>links.map(a=>a.dataset.finding));
    assert.ok(await page.$(picker),"missing page size control");
    assert.deepEqual(await page.$$eval(picker+" option",os=>os.map(o=>Number(o.value))),[10,20,25,50,100,250]);
    assert.equal(await page.$eval(picker,el=>el.value),"20");
    assert.deepEqual(await visibleIds(),large.slice(40,60).map(x=>x.id));
    assert.deepEqual(requests.map(r=>r.start),[0,100,0,100,200]);
    const chosen='[data-finding="'+large[54].id+'"]';
    await click(chosen);
    await wait("[data-source]");
    for(const size of [10,25,50,100,250]){
      await page.select(picker,String(size));
      await page.waitForFunction(n=>document.querySelectorAll("[data-finding]").length===n,{},size);
      const first=Math.floor(54/size)*size;
      assert.deepEqual(await visibleIds(),large.slice(first,first+size).map(x=>x.id));
      assert.ok(await page.$('tr[aria-selected=true] '+chosen));
      const params=new URL(page.url()).searchParams;
      assert.equal(params.get("q"),"window");
      assert.equal(params.get("verdict"),"pending");
      assert.equal(params.get("page"),String(first/size+1));
    }
    await click(".rgClose");
    await wait(".frSplit[data-expanded=false]");
    const firstPage=await visibleIds();
    await click('[data-page="2"]');
    await wait('[data-page="2"][aria-current=page]');
    assert.deepEqual(firstPage.concat(await visibleIds()),large.map(x=>x.id));
    await page.select(picker,"10");
    await wait('[data-page="26"][aria-current=page]');
    assert.deepEqual(await visibleIds(),large.slice(250).map(x=>x.id));
    await click("[data-finding]");
    await wait("[data-source]");
    await page.goBack();
    await wait('[data-page="26"][aria-current=page]');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.finding),large[250].id);
    await page.goto(scoped+"&rows=9999&page=-1");
    await wait("[data-finding]");
    assert.deepEqual(await visibleIds(),large.slice(0,20).map(x=>x.id));
    const head=column=>'.rg th[data-col="'+column+'"] button';
    await click(head("severity"));
    await wait('.rg th[data-col="severity"][aria-sort="ascending"]');
    for(let i=0;i<2;i++){
      await page.keyboard.down("Shift");
      await click(head("title"));
      await page.keyboard.up("Shift");
      await wait('.rg th[data-col="title"][aria-sort="'+(i?"descending":"ascending")+'"]');
    }
    await wait("[data-finding]");
    assert.deepEqual(requests.slice(-3).map(r=>r.order),Array(3).fill("severity,-title"));
    assert.ok(requests.every(r=>r.size>0&&r.size<=100));
    assert.deepEqual(await visibleIds(),[...large].sort((a,b)=>b.title.localeCompare(a.title)).slice(0,20).map(x=>x.id));
    assert.ok(await page.$('.rg th[data-col="severity"][data-rank="1"]'));
    await page.goBack();
    await wait('.rg th[data-col="title"][aria-sort="ascending"]');
    assert.ok(await page.$('.rg th[data-col="severity"][data-rank="1"]'));
    items.splice(0,items.length,...records);
    if(process.env.PAGING_ONLY){
      assert.deepEqual(errors,[]);
      console.log("T01: all six sizes, filtered 257 rows, selection, back navigation, malformed URL OK");
      return;
    }
    for(const [width,height] of [[1366,768],[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      await page.goto(start);
      await wait("[data-finding]");
      assert.equal(await page.$("[data-reading-review]"),null);
      assert.ok(await page.$("[data-live-workspace]"));
      assert.match(await page.$eval("[data-live-workspace] .client",el=>el.textContent),/ENG-01/);
      await click("[data-quick=pending]");
      await wait('[data-quick=pending][aria-current=true]');
      assert.equal(new URL(page.url()).searchParams.get("focus"),"pending");
      await click("[data-quick=pending]");
      await wait("[data-quick=bookmarked]");
      assert.equal(await page.$("[data-quick][aria-current]"),null);
      assert.equal(await page.$eval("[data-quick=pending] small",el=>Number(el.textContent)),items.filter(x=>x.verdict==="pending").length);
      if(width===1366){
        await click('.rgStats [data-level="critical"]');
        await wait('.rgStats [data-level="critical"][aria-pressed=true]');
        await wait("[data-finding]");
        const pending=items.filter(x=>x.severity==="critical"&&x.verdict==="pending").length;
        assert.equal(await page.$eval("[data-quick=pending] small",el=>Number(el.textContent)),pending);
        await click("[data-quick=pending]");
        await page.waitForFunction(n=>document.querySelectorAll("[data-finding]").length===n,{},pending);
        await click("[data-quick=pending]");
        await click('.rgStats [data-level="critical"]');
        await wait('.rgStats [data-level="critical"][aria-pressed=false]');
        await wait("[data-finding]");
      }
      const pin=".rg tbody button[aria-pressed]";
      await click(pin);
      await click("[data-quick=bookmarked]");
      await page.waitForFunction(()=>document.querySelectorAll("[data-finding]").length===1);
      await click("[data-quick=bookmarked]");
      await click(pin);
      if(process.env.CAPTURE_FINDINGS&&width===1366)await page.screenshot({path:".local/live-workspace.png"});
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
      await page.select("[data-risk-focus]","needs-review");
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
      const badgeStyles=()=>page.$$eval(".frPair .frBadge",nodes=>nodes.map(n=>[n.dataset.level,getComputedStyle(n).backgroundColor]));
      const before=await badgeStyles();
      await page.select(".appBar [data-language]","ar");
      assert.deepEqual(await badgeStyles(),before);
      assert.match(await page.$eval(".frPair .frBadge",n=>n.textContent),/[ء-ي]/);
      await page.select(".appBar [data-language]","en");
      await fits();
      if(process.env.CAPTURE_FINDINGS&&width===1366)await page.screenshot({path:".local/d072-compare.png"});
      await click(".frPair button");
      await wait("[data-source]");
      assert.equal(new URL(page.url()).searchParams.get("batch_id"),id(201));
      assert.equal(new URL(page.url()).searchParams.get("focus"),null);
      await page.goBack();
      await wait("[data-diff]");
      await page.goBack();
      await wait("[data-level=critical][aria-pressed=true]");
    }
    await page.setViewport({width:1366,height:768});
    const filtered=start+"&q=review";
    await page.goto(start);
    await wait("[data-finding]");
    await page.select("[data-risk-focus]","needs-priority");
    await page.waitForFunction(()=>document.querySelectorAll("[data-finding]").length===15);
    assert.equal(new URL(page.url()).searchParams.get("focus"),"needs-priority");
    await page.select(".appBar [data-language]","ar");
    await wait("html[dir=rtl]");
    assert.match(await page.$eval(".rg h1",el=>el.textContent),/النتائج/);
    assert.match(await page.$eval("[data-finding]",el=>el.textContent),/Office review/);
    await click("[data-finding]");
    await wait("[data-source]");
    assert.match(await page.$eval(".frDetail",el=>el.innerText),/مصادر الحقول/);
    assert.match(await page.$eval("[data-origin-batch]",el=>el.innerText),/مكتملة/);
    await fits();
    await page.select(".appBar [data-language]","en");
    await page.goto(start+"&focus=urgent");
    await wait(".frEmpty");
    assert.equal(await page.$("[data-reading-review]"),null);
    items[0].priority=2;
    items[4].priority=3;
    await page.reload();
    await wait("[data-finding]");
    assert.deepEqual(await page.$$eval("[data-finding]",els=>els.map(el=>el.dataset.finding)),[id(1)]);
    items[0].priority=items[4].priority=null;
    await click("[aria-label='Clear filters']");
    await wait("[data-finding]");
    await page.goto(filtered);
    await wait("[data-finding]");
    assert.equal((await page.$$("[data-finding]")).length,20,"expected a bounded first page");
    await click('[aria-label="Next findings page"]');
    await click('[aria-label="Next findings page"]');
    await wait('[data-page="3"][aria-current="page"]');
    assert.equal((await page.$$("[data-finding]")).length,18);
    const row='a[data-finding="'+id(56)+'"]';
    await wait(row);
    const list=page.url();
    const scroll=()=>page.$eval(".frScroll",el=>el.scrollTop);
    await page.$eval(row,el=>el.scrollIntoView({block:"center"}));
    const top=await scroll();
    assert.ok(top>0);
    await click(row);
    await wait('[data-source]');
    const detail=page.url();
    const source='a[data-source]';
    const sourceURL=await page.$eval(source,a=>a.href);
    assert.equal(new URL(sourceURL).searchParams.get("finding"),id(56));
    await click(source);
    await wait("[data-origin] .frValue");
    assert.equal(page.url(),sourceURL);
    updates++;
    await page.evaluate(()=>window.dispatchEvent(new Event("live-operations")));
    await page.waitForFunction(()=>document.querySelector(".frTotals b")?.textContent==="90");
    assert.equal(page.url(),sourceURL);
    await page.goBack();
    await wait(source);
    await page.waitForFunction(()=>document.activeElement?.hasAttribute("data-source"));
    assert.equal(page.url(),detail);
    await page.goBack();
    await wait(row);
    await page.waitForFunction(id=>document.activeElement?.dataset.finding===id,{},id(56));
    assert.equal(page.url(),list);
    assert.ok(Math.abs(await scroll()-top)<3,"list scroll lost");
    await fits();
    // Back restores keyboard focus. A light focus background hides dark-mode text.
    await page.waitForFunction(()=>{
      const row=document.activeElement?.closest("tr");
      if(!row)return false;
      return !row.getAnimations().some(a=>a.playState==="running");
    },{timeout:3500});
    assert.ok(await page.evaluate(()=>{
      const luminance=color=>{
        const [r,g,b]=color.match(/\d+/g).slice(0,3).map(value=>{
          const v=Number(value)/255;
          return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
        });
        return .2126*r+.7152*g+.0722*b;
      };
      const bg=luminance(getComputedStyle(document.activeElement.closest("tr")).backgroundColor);
      const fg=luminance(getComputedStyle(document.activeElement).color);
      return (fg+.05)/(bg+.05)>=4.5;
    }),"Returning to the register must keep the focused row dark");
    await page.screenshot({path:".local/s27-list.png"});
    await page.goForward();
    await wait(source);
    assert.equal(page.url(),detail);
    await page.goForward();
    await wait("[data-origin] .frValue");
    assert.equal(page.url(),sourceURL);
    const tab=await browser.newPage();
    await tab.setViewport({width:1366,height:768});
    await fixture(tab);
    await tab.goto(sourceURL);
    await tab.waitForSelector("[data-origin] .frValue",{timeout:7000});
    assert.equal(await tab.$eval("tr[aria-selected=true] [data-finding]",a=>a.dataset.finding),id(56));
    const filteredSource=new URL(sourceURL);
    filteredSource.searchParams.set("q","office");
    await tab.goto(filteredSource.href);
    for(const lang of ["en","ar"]){
      await tab.select(".appBar [data-language]",lang);
      await tab.waitForSelector("[data-origin] .frValue");
      const link=await tab.$("[data-source-reading]");
      assert.ok(link,"missing source reading link");
      const dest=new URL(await link.evaluate(a=>a.href));
      assert.deepEqual(Object.fromEntries(dest.searchParams),{case:id(99),period,batch:id(201),receipt:id(301),reading:id(501)});
      await link.click();
      await tab.waitForSelector('[data-reading-id="'+id(501)+'"]',{timeout:6000});
      await tab.goBack();
      await tab.waitForSelector("[data-origin] .frValue");
      assert.equal(tab.url(),filteredSource.href);
    }
    await tab.select(".appBar [data-language]","en");
    await tab.close();
    await page.bringToFront();
    await wait("[data-origin] .frValue");
    await page.goBack();
    await wait(source);
    await click("[data-mode=verdict]");
    await page.type("[data-reason]","Check later");
    const prior=contextReads;
    const other=await browser.newPage();
    await other.bringToFront();
    await page.waitForFunction(()=>document.hidden,{polling:50,timeout:3000});
    interrupted=true;
    await page.bringToFront();
    await wait("main [role=alert] button");
    assert.equal(await page.$eval(".frDesk",el=>el.hidden&&el.inert),true);
    interrupted=false;
    await click("main [role=alert] button");
    await wait("[data-reason]");
    assert.ok(contextReads>prior);
    assert.equal(await page.$eval("[data-reason]",el=>el.value),"Check later");
    await other.close();
    async function cancelLeave(action){
      const cancelled=new Promise(resolve=>page.once("dialog",async d=>{await d.dismiss();resolve();}));
      await action();
      await Promise.race([cancelled,new Promise((_,reject)=>setTimeout(()=>reject(Error("Missing unsaved warning")),4000))]);
    }
    await cancelLeave(()=>click('[aria-label="Refresh findings"]'));
    assert.equal(await page.$eval("[data-reason]",el=>el.value),"Check later");
    await cancelLeave(()=>page.evaluate(()=>history.back()));
    // The router replays the blocked entry after the browser dispatches popstate.
    await page.waitForFunction(url=>location.href===url,{timeout:3000},detail);
    assert.equal(page.url(),detail);
    assert.equal(await page.$eval("[data-reason]",el=>el.value),"Check later");
    page.once("dialog",d=>d.accept());
    await click("[data-mode=evidence]");
    await wait(source);
    moved=true;
    const before=contextReads;
    await page.goBack();
    await wait("main [role=alert]");
    assert.ok(contextReads>before);
    assert.equal(await page.$("[data-finding],[data-origin],[data-source],[data-live-workspace]"),null);
    await page.goto(sourceURL);
    await wait("main [role=alert]");
    assert.equal(await page.$("[data-finding],[data-origin],[data-source],[data-live-workspace]"),null);
    console.log("S27: page 3, links, live totals, focus, scroll, Back/Forward, unsaved text and stale assignment OK");
    assert.equal(writes,3);
    assert.deepEqual(errors,[]);
    console.log("D07.2 laptop layouts, current citations, compare and native Back OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
