const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174";
const list=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],writes=[];
    let actor="analyst",proposal;
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request",req=>{
      const path=new URL(req.url()).pathname;
      if(!path.startsWith("/api/v1/"))return req.continue();
      const key=path.slice(8);
      let data=({"auth/session":{user:{role:actor,display_name:"Reader"},period_id:"session"},
        "auth/csrf":{csrf_token:"test"},engagements:list([{id:"case",name:"Test",reference:"Lab",status:"active",period_id:"period"}]),
        "reader-proposals":list(proposal?[proposal]:[])})[key]||list([]);
      if(req.method()!=="GET"){
        const body=JSON.parse(req.postData());
        writes.push({key,body,headers:req.headers()});
        const state=body.decision==="publish"?"published":body.decision==="return"?"returned":body.submit?"submitted":"draft";
        proposal={...proposal,...body,id:"p",assignment_id:"period",engagement_id:"case",state,version:writes.length};
        data=proposal;
      }
      return req.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
    });
    const open=async role=>{
      actor=role;
      await page.goto(base+"/integrations/mapped_csv");
      await page.waitForSelector("[data-proposal-panel]");
      await page.click("[data-proposal-panel] summary");
    };
    const click=async s=>{const n=await page.waitForSelector(s,{visible:true});await n.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));await n.click();};
    await open("analyst");
    await page.select("[data-proposal-case]","case");
    await click("[data-proposal-sample]");
    await page.keyboard.sendCharacter("address,code,name,severity,notes\nhost.test,F01,Review,Urgent,confidential");
    await click("[data-suggest-mapping]");
    assert.equal(await page.$eval("[data-map-field=identifier]",el=>el.value),"code");
    await click("[data-map-field=level_high]");
    await page.keyboard.sendCharacter("Urgent");
    await page.waitForSelector("[data-preview-level=high]");
    await page.select(".appBar [data-language]","ar");
    await page.setViewport({width:390,height:850});
    await click("[data-proposal-save]");
    await page.waitForSelector("[data-proposal-state=draft]");
    assert.equal(writes[0].headers["x-period-id"],"period");
    assert.ok(!JSON.stringify(writes).includes("confidential")&&!JSON.stringify(writes).includes("host.test"));
    await click("[data-proposal-open]");
    assert.equal(await page.$eval("[data-proposal-sample]",el=>el.value),"");
    assert.ok(await page.$eval("[data-proposal-submit]",el=>el.disabled));
    await click("[data-map-field=tool]");
    await page.keyboard.down("Control");
    await page.keyboard.press("a");
    await page.keyboard.up("Control");
    await page.keyboard.sendCharacter("Review Tool");
    await click("[data-proposal-submit]");
    await page.waitForSelector("[data-proposal-state=submitted]");
    assert.equal(await page.$("[data-review-publish]"),null);
    await open("manager");
    await click("[data-proposal-open]");
    assert.equal(await page.$("[data-proposal-sample]"),null);
    assert.ok(await page.$eval("[data-proposal-panel]",el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await page.$eval("[data-review-publish]",el=>el.disabled));
    await page.type("[data-review-reason]","Verified mapping");
    await click("[data-review-publish]");
    await page.waitForSelector("[data-proposal-state=published]");
    assert.equal(writes[2].headers["x-expected-version"],"2");
    assert.equal(writes[2].headers["x-period-id"],"session");
    assert.deepEqual(errors,[]);
    console.log("Proposal UI: suggestions, alias, private sample, draft, assignment, manager review OK");
  }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
