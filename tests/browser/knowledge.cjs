// The manager works inside a bounded laptop workspace. No real file or record is sent.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");

async function exercise(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const errors=[],writes=[],batches=[];
    let role="manager";
    page.on("pageerror",err=>errors.push(err.message));
    await page.setViewport({width:1366,height:768});
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const url=new URL(r.url());
      if(!url.pathname.startsWith("/api/v1/"))return r.continue();
      const path=url.pathname.slice(8);
      const items=path==="clients"?[{id:"client1",name:"Cedar",reference:"A",active:true}]:path==="knowledge/batches"?batches:path.endsWith("/rows")?
        Array.from({length:30},(_,i)=>({ordinal:i+1,external_key:"CVE-2026-"+(1000+i),
          disposition:i?"add":"reject",reason:i?null:"Invalid date",
          diff:[{field:"product",before:null,after:"Service",locator:"line "+(2+i)}]})):[];
      let data=path.endsWith('/rows')?{items,total:100,next_cursor:'next'}:{items,total:items.length,next_cursor:null};
      if(path==="auth/session")data={user:{role,display_name:"Case manager"},period_id:"pw"};
      if(path==="auth/csrf")data={csrf_token:"mock"};
      if(r.method()==="POST"){
        writes.push([path,r.headers()]);
        if(path==="knowledge/previews"){
          data={id:"b1",filename:"sample.csv",version:1,source:"KEV",source_release:"v1",
            state:"preview",created_at:"2026-12-24T12:00:00Z",sha256:"a".repeat(64),
            columns:["cveID","product"],total:100,additions:60,updates:20,duplicates:15,rejected:5};
          batches.unshift(data);
        }else{
          const body=JSON.parse(r.postData());
          writes.at(-1).push(body);
          data={...batches[0],state:"applied",version:2};
          batches[0]=data;
        }
      }
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
    });
    const start=process.env.WEB_ORIGIN+"/knowledge";
    await page.goto(start);
    const wait=s=>page.waitForSelector(s,{timeout:6000});
    const click=s=>page.locator(s).setTimeout(6000).click();
    await click("[data-new-import]");
    const picker=await wait("[data-csv]");
    await picker.uploadFile(".local/sample.csv");
    await click("[data-preview]");
    await wait("[data-import-row]");
    await page.type("[data-import-reason]","Checked exclusions");
    assert.equal(await page.$eval("[data-apply]",el=>el.disabled),true);
    await click("[data-exclusions]");
    for(const [width,height] of [[1536,864],[1280,720]]){
      await page.setViewport({width,height});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 &&
        document.documentElement.scrollWidth<=innerWidth+1));
    }
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d082-preview.png"});
    await click("[data-apply]");
    await wait("[data-reverse]");
    assert.equal(writes[1][2].acknowledge_exclusions,true);
    assert.equal(writes[1][1]["x-expected-version"],"1");
    await page.goto(start+"?tab=Deadlines");
    await click(".kbSelect");
    await click("[data-new-policy]");
    await page.type("[name=critical]","7");
    await page.$eval("[name=effective]",e=>{e.value="2026-12-15T09:00";});
    await click("[data-save-policy]");
    await wait("[data-new-policy]");
    assert.equal(writes.at(-1)[0],"clients/client1/deadline-policies");
    assert.equal(writes.at(-1)[2].rules[0].days,7);
    role="analyst";
    await page.goto(start);
    await wait("[data-suggest]");
    assert.equal(await page.$("[data-new-import]"),null);
    assert.deepEqual(errors,[]);
    console.log("D08.2 laptop preview, acknowledgement, version and role controls OK");
  } finally {await browser.close();}
}
exercise().catch(err=>{console.error(err);process.exitCode=1;});
