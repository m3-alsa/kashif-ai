// The manager works inside a bounded laptop workspace. No real file or record is sent.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");

async function exercise(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const errors=[],writes=[],batches=[];
    let role="manager";
    const previewKeys=[];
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
      if(path==="dictionaries")data={items:[{id:"rev",state:"draft",revision:2,version:3}],next_cursor:null};
      if(path==="dictionaries/rev/entries")data={items:Array.from({length:28},(_,i)=>({
        id:"term"+i,label:"Device "+i,category:"Assets",normalized_key:"device"+i,definition:"Inventory item"
      })),next_cursor:null};
      if(path==="auth/session")data={user:{role,display_name:"Case manager"},period_id:"pw"};
      if(path==="auth/csrf")data={csrf_token:"mock"};
      if(r.method()==="POST"){
        if(path==="knowledge/previews"){
          previewKeys.push(r.headers()["idempotency-key"]);
          if(previewKeys.length<3)return r.abort("failed");
        }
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
    const language=lang=>page.select(".appBar [data-language]",lang);
    await page.goto(process.env.WEB_ORIGIN+"/dictionary");
    await wait("[data-add-term]");
    await language("ar");
    assert.match(await page.$eval(".glossary",e=>e.innerText),/إضافة مصطلح/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/dictionary-ar.png"});
    await click("[data-add-term]");
    await page.type(".termEditor [name=label]","جهاز");
    await page.type(".termEditor [name=category]","Assets");
    await page.type(".termEditor [name=normalized_key]","device1");
    await wait(".termEditor [role=alert]");
    assert.equal(await page.$eval(".termEditor button[type=submit]",el=>el.disabled),true);
    await language("en");
    assert.equal(await page.$eval(".termEditor [name=label]",el=>el.value),"جهاز");
    await page.keyboard.press("Escape");
    await click(".exitEdit .danger");
    await page.goto(start);
    await click("[data-new-import]");
    const picker=await wait("[data-csv]");
    const template=await page.$eval("[download='kev-template.csv']",el=>decodeURIComponent(el.href.split(",").slice(1).join(",")));
    assert.equal(template.trim(),"cveID,vendorProject,product,vulnerabilityName,dateAdded,dueDate");
    await page.$eval("[data-csv]",el=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File([],"empty.csv"));
      el.files=transfer.files;el.dispatchEvent(new Event("change",{bubbles:true}));
    });
    assert.equal(await page.$eval("[data-preview]",el=>el.disabled),true);
    assert.equal(writes.length,0);
    await picker.uploadFile(".local/sample.csv");
    await language("ar");
    assert.match(await page.$eval("[data-preview]",e=>e.innerText),/معاينة التغييرات/);
    assert.equal(await page.$eval("[data-csv]",e=>e.files[0].name),"sample.csv");
    await click("[data-preview]");
    await wait(".kbRight [role=alert]");
    await click("[data-preview]");
    await page.waitForFunction(()=>document.querySelector(".kbRight [role=alert]")&&!document.querySelector("[data-preview]").disabled);
    await page.type("[name=source_release]","2");
    await click("[data-preview]");
    await wait("[data-import-row]");
    assert.ok(previewKeys[0]);
    assert.equal(previewKeys[0],previewKeys[1]);
    assert.notEqual(previewKeys[1],previewKeys[2]);
    await page.type("[data-import-reason]","Checked exclusions");
    assert.equal(await page.$eval("[data-apply]",el=>el.disabled),true);
    await click("[data-exclusions]");
    assert.match(await page.$eval(".kbStats",e=>e.innerText),/مكررات/);
    await click("[data-import-row] summary");
    assert.match(await page.$eval("[data-import-row]",e=>e.innerText),/تاريخ غير صالح/);
    assert.match(await page.$eval("[data-import-row]",e=>e.innerText),/السطر 2/);
    assert.match(await page.$eval("[data-import-row]",e=>e.innerText),/قبل التغيير/);
    for(const [width,height] of [[1536,864],[1280,720]]){
      await page.setViewport({width,height});
      assert.ok(await page.evaluate(()=>document.querySelector(".kbClose").getBoundingClientRect().bottom<=
        document.querySelector(".kbStats").getBoundingClientRect().top),"close button overlaps row filters");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 &&
        document.documentElement.scrollWidth<=innerWidth+1));
    }
    if(process.env.CAPTURE_FINDINGS)await page.screenshot({path:".local/d082-preview.png"});
    await language("en");
    assert.equal(await page.$eval("[data-import-reason]",e=>e.value),"Checked exclusions");
    assert.equal(await page.$eval("[data-exclusions]",e=>e.checked),true);
    await click("[data-apply]");
    await wait("[data-reverse]");
    assert.equal(writes[1][2].acknowledge_exclusions,true);
    assert.equal(writes[1][1]["x-expected-version"],"1");
    await page.goto(start+"?tab=Deadlines");
    await click(".kbSelect");
    await click("[data-new-policy]");
    await page.type("[name=critical]","7");
    await page.$eval("[name=effective]",e=>{e.value="2026-12-15T09:00";});
    await language("ar");
    assert.match(await page.$eval("[data-save-policy]",e=>e.innerText),/اعتماد/);
    await click("[data-save-policy]");
    await wait("[data-new-policy]");
    assert.equal(writes.at(-1)[0],"clients/client1/deadline-policies");
    assert.equal(writes.at(-1)[2].rules[0].days,7);
    assert.equal(writes.at(-1)[2].rules[0].severity,"critical");
    assert.equal(writes.at(-1)[2].calendar,"calendar_days");
    assert.equal(writes.at(-1)[2].effective_at,"2026-12-15T09:00:00.000Z");
    role="analyst";
    await page.goto(start);
    await wait("[data-suggest]");
    assert.equal(await page.$("[data-new-import]"),null);
    assert.deepEqual(errors,[]);
    console.log("D08.2 laptop preview, acknowledgement, version and role controls OK");
  } finally {await browser.close();}
}
exercise().catch(err=>{console.error(err);process.exitCode=1;});
