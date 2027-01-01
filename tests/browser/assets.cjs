// Read-only fixture test. It cannot submit files or alter live records.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const id=n=>String(n).padStart(8,"0")+"-0000-4000-8000-"+String(n).padStart(12,"0");
const hosts=["Accounts","Sales","Branch","Accounts"].map((display_name,i)=>({
  id:id(i+1),display_name,kind:"host",version:1,last_seen:null,criticality:null,criticality_basis:null
}));
const edges=["observed","inferred","rejected"].map((state,i)=>({
  id:id(10+i),from_asset_id:id(1),to_asset_id:id(2+i),kind:"dependency",state,sources:[id(20+i)],version:1
}));
const pageOf=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    const root="engagements/"+id(99);
    const data={
      "auth/session":{user:{role:"analyst",display_name:"Case analyst"},period_id:id(90)},
      [root]:{id:id(99),name:"Annual review",reference:"ENG-01",client_name:"Cedar Trading",period_id:id(98)},
      [root+"/assets"]:pageOf(hosts),[root+"/relations"]:pageOf(edges),
      ["assets/"+id(1)+"/services"]:pageOf([{id:id(55),asset_id:id(1),transport:"tcp",port:53,endpoint:"Accounts",name:null,product:"Example",release:"1.2"},{id:id(56),asset_id:id(1),transport:"udp",port:53,name:"Directory"}]),
      ["assets/"+id(1)+"/service-links"]:pageOf([{asset_id:id(1),service_id:id(55),title:"Review fixture",
        finding_id:id(71),occurrence_id:id(72),state:"eligible",address:"192.0.2.5",port:53,transport:"tcp",
        inventory_path:"/nmaprun/host[1]/ports/port[1]",result_path:"line 3",inventory_observation:id(40),
        result_observation:id(41),version:2,token:"a".repeat(64)}]),
      ["assets/"+id(1)+"/sources"]:pageOf([{asset_id:id(1),field:"release",value:"1.2",locator:"record 5",observation_id:id(40),service_id:id(55)}]),
    };
    page.on("request",r=>{
      const path=new URL(r.url()).pathname;
      if(!path.startsWith("/api/v1/"))return process.argv[2]?require("./static-bundle.cjs")(r,process.argv[2],"/assets"):r.continue();
      const body=path.includes("/observations/")?{id:path.split("/").pop(),kind:"service",ordinal:5,locator:"record 5",
        normalized:[{key:"release",value:"1.2"}],field_sources:[{key:"release",value:"record 5"}]}:data[path.slice(8)]||pageOf([]);
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
    });
    const start=(process.env.WEB_ORIGIN||"http://127.0.0.1:4174")+"/assets?case="+id(99)+"&period="+id(98);
    await page.setViewport({width:1440,height:970});
    await page.goto(start);
    const wait=s=>page.waitForSelector(s,{visible:true,timeout:5500});
    const click=s=>page.locator(s).setTimeout(6000).click();
    await wait("[data-asset-node]");
    assert.equal((await page.$$("[data-asset-node]")).length,4);
    assert.deepEqual(await page.$$eval("[data-edge]",els=>els.map(e=>e.dataset.edge).sort()),["inferred","observed"]);
    await click("[data-zoom-in]");
    await wait('[data-zoom="125"]');
    await click('[data-asset-node="'+id(1)+'"]');
    await wait("[data-service]");
    await wait("[data-service-link=eligible]");
    await click("[data-review-link]");
    await wait("[data-link-action=accept]:disabled");
    await page.type("[data-link-reason]","Source review");
    await wait("[data-link-action=accept]:enabled");
    await click("[data-review-link]");
    assert.match(await page.$eval("[data-service]",e=>e.textContent),/Unnamed/);
    assert.ok(await page.$("[data-next-match]"),"same address navigation missing");
    await click("[data-next-match]");
    await wait('[data-asset-detail="'+id(4)+'"]');
    assert.equal(new URL(page.url()).searchParams.get("asset"),id(4));
    await page.goBack();
    await wait('[data-asset-detail="'+id(1)+'"]');
    await page.type("[data-service-search]","53/tcp");
    assert.equal((await page.$$("[data-service]")).length,1);
    await click("[data-service]");
    await click("[data-citation]");
    await wait("[data-observation-detail]");
    await page.goBack();
    await wait('[data-service][aria-pressed=true]');
    await wait('[data-zoom="125"]');
    await page.click("[data-fit]");
    await wait('[data-zoom="100"]');
    for(const [width,height] of [[1366,768],[1280,720],[1536,864]]){
      await page.setViewport({width,height});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1),"page too tall at "+width);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
      if(process.env.CAPTURE_ASSETS==="1")await page.screenshot({path:".local/d07-map-"+width+".png",fullPage:true});
    }
    await page.type("[data-asset-search]","absent");
    await wait("[data-clear-assets]");
    await click("[data-clear-assets]");
    await wait("[data-asset-node]");
    await click("[data-table-mode]");
    await wait("[data-relation-table]");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval("[data-relation-table]",el=>el.innerText),/تبعية/);
    await click("[data-relation-source]");
    await wait("[data-observation-detail] strong");
    assert.match(await page.$eval("[data-observation-detail] strong",el=>el.innerText),/خدمة/);
    await page.select(".appBar [data-language]","en");
    await wait("[data-observation-detail]");
    await page.goto(start+"&asset="+id(80));
    await wait("[data-missing-asset]");
    await page.goto(start+"&asset="+id(1)+"&observation="+id(88)+"&field=release");
    await wait("[data-missing-citation]");
    assert.equal(await page.$("[data-observation-detail]"),null);
    await page.goto(start+"&asset="+id(1)+"&service="+id(55)+"&observation="+id(40)+"&field=release");
    await wait("[data-observation-detail]");
    data[root+"/assets"]=pageOf([{...hosts[0],display_name:"192.0.2.15"},
      {...hosts[1],display_name:"192.0.2.15",kind:"endpoint"},{...hosts[2],display_name:"192.0.2.150"}]);
    await page.goto(start+"&asset="+id(1));
    await wait("[data-address-suggestion]");
    assert.equal((await page.$$("[data-address-suggestion] button")).length,1);
    await click("[data-address-suggestion] button");
    await wait('[data-asset-detail="'+id(2)+'"]');
    data[root+"/assets"]=pageOf(Array.from({length:600},(_,i)=>({...hosts[0],id:id(i+1),display_name:"Office "+(i+1)})));
    await page.goto(start+"&asset="+id(600));
    await wait("[data-asset-row][aria-pressed=true]");
    assert.equal((await page.$$("[data-asset-row]")).length,25);
    assert.ok(await page.$eval("[data-asset-row][aria-pressed=true]",el=>
      el.getBoundingClientRect().bottom<=el.closest(".atScroll").getBoundingClientRect().bottom),"visible bookmarked row");
    assert.equal(await page.$("[data-asset-node]"),null);
    await click("[data-prev-assets]");
    await wait('[data-asset-row="'+id(551)+'"]');
    await page.goBack();
    await wait('[data-asset-row="'+id(600)+'"][aria-pressed=true]');
    await page.select(".appBar [data-language]","ar");
    await wait("html[dir=rtl]");
    assert.equal(await page.$eval(".appPath b",el=>el.textContent),"الأصول");
    assert.equal(await page.$eval("h1",el=>el.textContent),"الأصول والخدمات");
    assert.equal(await page.$eval("[data-asset-row][aria-pressed=true] bdi",el=>el.textContent),"Office 600");
    assert.ok(await page.evaluate(()=>document.querySelector(".appSide").getBoundingClientRect().right===innerWidth&&document.documentElement.scrollWidth<=innerWidth));
    // Old endpoint bookmarks must open the host after a reviewed association.
    data[root+"/assets"]=pageOf([{...hosts[0],aliases:["alias.test"],endpoint_ids:[id(72)]}]);
    data["auth/session"].user.role="reviewer";
    await page.setViewport({width:390,height:844});
    await page.goto(start+"&asset="+id(72)+"&q=alias.test");
    await wait('[data-asset-detail="'+id(1)+'"]');
    await click("[data-review-link]");
    assert.equal(await page.$("[data-link-action]"),null);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"mobile overflow");
    assert.match(await page.$eval("[data-service-link]",el=>el.innerText),/تطابقت بيانات الخدمة/);
    assert.deepEqual(errors,[]);
    console.log("D07.1 map, evidence, missing name, rejected edge, zoom, history, empty selection and layouts OK");
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
