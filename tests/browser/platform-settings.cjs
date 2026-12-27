// All HTTP data is synthetic, including the policy mutation.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const origin=process.env.WEB_ORIGIN;
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    for(const role of ["analyst","reviewer","manager"]){
      const page=await browser.newPage();
      await page.setViewport({width:1280,height:720});
      const requests=[],errors=[];
      const model={id:"ai",version:3,active:true,kind:"local_model",release:"sample",code:"assistant.local",readiness:"unavailable",diagnostic:"credentials"};
      const config={version:3,values:[],defaults:[],history:[]};
      const empty={items:[],total:0,next_cursor:null};
      page.on("pageerror",e=>errors.push(e.message));
      await page.setRequestInterception(true);
      page.on("request",r=>{
        const url=new URL(r.url());
        if(!url.pathname.startsWith("/api/"))return r.continue();
        const path=url.pathname.slice(8);
        const reply=data=>r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
        if(path.startsWith("components"))requests.push(path);
        if(r.method()==="PUT"){
          assert.equal(path,"components/ai");
          assert.equal(r.headers()["x-expected-version"],"3");
          assert.equal(r.headers()["x-period-id"],"session");
          assert.ok(r.headers()["idempotency-key"]);
          const body=JSON.parse(r.postData());
          assert.equal(body.model_release,"sample");
          assert.equal(body.active,false);
          assert.equal(body.reason,"maintenance");
          model.active=false;model.version++;config.version++;
          return reply(model);
        }
        return reply(({
          "auth/session":{user:{role,display_name:role},period_id:"session"},
          "auth/csrf":{csrf_token:"csrf"},
          components:{...empty,total:2,items:[model,{...model,id:"xml",kind:"reader",reader_name:"Nmap",reader_id:"reader",version:4}]},
          "components/xml/settings":{...config,version:3},
          "components/ai/settings":config,
        })[path]??empty);
      });
      await page.goto(origin+"/settings",{waitUntil:"networkidle2"});
      const wait=s=>page.waitForSelector(s,{visible:true,timeout:5000});
      await wait("[data-app-nav]");
      assert.equal(!!await page.$('a[href="/settings"]'),role==="manager");
      if(role==="manager"){
        await wait("[data-platform-settings]");
        await page.select(".appBar [data-language]","ar");
        await page.type("[data-settings-index] input[type=search]","Nmap");
        assert.equal(await page.$("[data-setting-id=ai]"),null);
        assert.ok(await page.$("[data-setting-id=xml]"));
        await page.focus("[data-settings-index] input[type=search]");
        await page.keyboard.press("Escape");
        await wait("[data-setting-id=ai]");
        if(process.env.CAPTURE_THEME)await page.screenshot({path:".local/settings-ar.png"});
        await page.click("[data-setting-id=ai]");
        await wait("[data-enable]");
        assert.match(await page.$eval(".cpPolicy",e=>e.innerText),/النموذج المحلي/);
        assert.match(await page.$eval(".cpPolicy",e=>e.innerText),/رمز الدخول/);
        assert.match(await page.$eval(".cpPolicy",e=>e.innerText),/127\.0\.0\.1:1234/);
        await page.click("[data-enable]");
        await page.select("[data-reason]","maintenance");
        await page.click("[data-review]");
        await wait("[data-confirm-policy]");
        assert.equal(model.active,true);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight+1));
        await page.click("[data-confirm-policy]");
        await wait("[data-platform-saved]");
        await wait("[data-enable]");
        assert.equal(await page.$eval("[data-enable]",el=>el.checked),false);
        await page.goBack();
        await wait("[data-settings-index]");
        assert.ok(await page.$('a[href="/storage?tab=Schedules"]'));
        await page.click("[data-setting-id=xml]");
        await wait("[data-platform-settings] [role=alert]");
        assert.equal(await page.$("[data-enable]"),null,"never edit against mismatched policy versions");
        assert.deepEqual(errors,[]);
      }else{
        await wait("[data-settings-denied]");
        assert.deepEqual(requests,[]);
      }
      await page.close();
    }
    console.log("PASS manager policy review, versioned save, reload, RTL, history and restricted roles");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
