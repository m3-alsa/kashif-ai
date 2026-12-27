// Repeatable layout and history checks, with synthetic API responses only.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174";
const id="00000000-0000-4000-8000-000000000001";
const job={id,period_id:id,reference:"ENG-01",name:"Office infrastructure",client_name:"Cedar Trading",client_id:id,status:"active",starts_at:"2025-01-01T00:00:00Z",ends_at:"2032-01-01T10:30:00Z"};
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH,args:["--disable-background-networking","--disable-sync"]});
  try {
    for(const role of ["manager","analyst","reviewer"]){
      const page=await browser.newPage();
      const errors=[];
      let emptyQueue=false;
      page.on("pageerror",e=>errors.push(e.message));
      await page.setRequestInterception(true);
      page.on("request",r=>{
        const url=new URL(r.url());
        if(!url.pathname.startsWith("/api/"))return r.continue();
        const path=url.pathname.slice("/api/v1/".length);
        const empty={items:[],total:0,next_cursor:null};
        if(path==="engagements/"+id+"/summary"){
          assert.equal(r.headers()["x-period-id"],id);
          return r.respond({status:200,contentType:"application/json",body:JSON.stringify(
            role==="reviewer"?{rows:null,unique_findings:null,confirmed:null,partial:true}:
            {rows:31,unique_findings:7,confirmed:4,partial:true})});
        }
        const data={
          "auth/session":{user:{role,display_name:"Case "+role},period_id:id},
          engagements:{...empty,items:[job],total:1},
          ["engagements/"+id]:job,["engagements/"+id+"/scope"]:{limits:["Office"],exclusions:["Finance"]},
          clients:{...empty,items:[{id,name:job.client_name,reference:"CED",active:true}],total:1},
          dashboard:emptyQueue?{...empty,counts:{total:0,draft:0,in_progress:0,completed:0,other:0}}:{...empty,total:10,items:["Review inventory","Quarterly evidence","Validate records","Service inventory"].map((name,i)=>({
            id:String(i),created_at:new Date(Date.UTC(2026,1,4-i)).toISOString(),name,number:10-i,state:["draft","running","completed","partial"][i],
            engagement_id:id,period_id:id,client_name:job.client_name,engagement_name:job.name
          })),counts:{total:10,draft:1,in_progress:2,completed:6,other:1}},
        };
        return r.respond({status:200,contentType:"application/json",body:JSON.stringify(data[path]||empty)});
      });
      await page.setViewport({width:1440,height:900});
      await page.goto(base+"/",{waitUntil:"networkidle2"});
      assert.ok(await page.$("[data-app-nav]"),"Signed in users need a persistent navigation rail");
      assert.equal(!!await page.$('[data-app-nav] a[href="/accounts"]'),role==="manager");
      await page.waitForSelector("[data-home-case]",{timeout:4500});
      assert.equal(!!await page.$("[data-home-create]"),role==="analyst");
      await page.waitForSelector(".taskActivity .recharts-area-curve");
      assert.equal(await page.$$eval(".taskActivity .recharts-area-curve",curves=>curves.length),3);
      assert.ok(await page.$(".caseTime progress"));
      // Keyboard navigation and the pinned tools must respect the same role boundary as the rail.
      await page.click(".focusMode");
      assert.equal(await page.$eval(".appSide",el=>el.offsetWidth),0);
      await page.click(".focusMode");
      assert.ok(await page.$eval(".appSide",el=>el.offsetWidth)>0);
      await page.keyboard.press("/");
      assert.equal(await page.evaluate(()=>document.activeElement.matches(".routeSearch input")),true);
      assert.equal(!!await page.$('.homePanel .homeAdmin a[href="/accounts"]'),role==="manager");
      assert.ok((await page.$eval('.homeCase a[href^="/findings?"]',a=>a.getAttribute("href"))).includes("period="+id));
      await page.type(".routeSearch input","Employees");
      assert.equal(!!await page.$('.routeSearch a[href="/accounts"]'),role==="manager");
      await page.keyboard.press("Escape");
      await page.evaluate(()=>document.activeElement.blur());
      await page.setViewport({width:1366,height:768});
      const distribution=await page.$$eval(".homeDistribution span",nodes=>nodes.map(node=>node.getBoundingClientRect().width));
      assert.equal(distribution.length,4);
      assert.ok(Math.abs(distribution[2]/distribution[0]-6)<0.01);
      assert.equal(await page.$eval(".accountInitials",el=>el.textContent),"C"+role[0].toUpperCase());
      if(process.env.CAPTURE_ROLES==="1")await page.screenshot({path:".local/"+role+"-en.png"});
      await page.click("[data-home-summary]");
      await page.waitForSelector("[data-case-totals]",{timeout:3500});
      const totals=await page.$eval("[data-case-totals]",node=>node.textContent);
      if(role==="reviewer")assert.match(totals,/Awaiting readings/);
      else assert.match(totals,/31.*7.*4.*Partial evidence/);
      assert.equal(!!await page.$("[data-home-upload]"),role==="analyst");
      assert.equal(!!await page.$("[data-home-review]"),role==="reviewer");
      await page.select(".appBar [data-language]","ar");
      await page.waitForSelector("html[lang=ar] [data-case-totals]");
      for(const [width,height] of [[1440,1080],[390,844],[1366,768]]){
        await page.setViewport({width,height});
        // ResponsiveContainer measures the new element after the viewport changes.
        await page.waitForFunction(()=>{
          const chart=document.querySelector(".taskActivity .recharts-wrapper");
          return chart&&chart.offsetWidth>0&&Math.abs(chart.offsetWidth-chart.closest(".recharts-responsive-container").clientWidth)<=1;
        },{timeout:4000});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),role+" RTL overflow "+width);
        if(process.env.CAPTURE_ROLES==="1"&&width!==1366)
          await page.screenshot({path:".local/"+role+(width===390?"-phone":"")+"-ar.png"});
      }
      assert.match(await page.$eval(".homeHeading h1",el=>el.textContent),/[ء-ي]/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.select(".appBar [data-language]","en");
      emptyQueue=true;
      await page.click("[data-preferences]");
      assert.ok(await page.$("[data-theme-choice]"));
      await page.select("[data-theme-choice]","dark");
      await page.click("[data-density-toggle]");
      await page.click("[data-motion-toggle]");
      await page.keyboard.press("Escape");
      await page.reload();
      await page.waitForSelector("html[data-density=compact][data-motion=reduced] [data-preferences]",{timeout:6000});
      await page.click("[data-preferences]");
      await page.waitForSelector(".homeDistribution");
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),"dark");
      for(const selector of [".appBar",".appBody","dialog.displaySettings",".homeOverview .homeMetrics button"]){
        const backgrounds=await page.$$eval(selector,els=>els.map(el=>getComputedStyle(el).backgroundColor));
        assert.ok(backgrounds.every(c=>Number(c.match(/\d+/)[0])<100),selector+" "+backgrounds);
      }
      if(process.env.CAPTURE_THEME)await page.screenshot({path:".local/"+role+"-theme.png"});
      assert.ok(await page.$$eval(".homeDistribution span",rows=>rows.every(row=>row.getBoundingClientRect().width===0)));
      await page.click("[data-reset-display]");
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),"default");
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),"standard");
      await page.keyboard.press("Escape");
      if(process.env.LAPTOP_ONLY){
        await page.waitForSelector("[data-home-case]");
        await page.click("[data-home-case]");
        await page.waitForSelector("[data-case-state=active]",{timeout:5000});
        await page.select(".appBar [data-language]","ar");
        assert.match(await page.$eval(".cases .heading",e=>e.innerText),/[ء-ي]/);
        if(process.env.CAPTURE_ROLES==="1")await page.screenshot({path:".local/"+role+"-engagement-ar.png"});
        assert.match(await page.$eval(".caseTag",e=>e.textContent),/[ء-ي]/);
        assert.match(await page.$eval(".caseDates",e=>e.textContent),/٢٠٣٢/);
        assert.equal(!!await page.$("[data-case-new]"),role==="analyst");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.select(".appBar [data-language]","en");
        await page.goBack();
        await page.waitForSelector("[data-home-case]");
        assert.deepEqual(errors,[]);
        await page.close();
        console.log(role+" bilingual dashboard, scope and role shortcuts OK");
        continue;
      }
      for(const width of [1440,1024,390]){
        await page.setViewport({width,height:900});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),role+" overflow "+width);
        if(process.env.CAPTURE_ROLES==="1")await page.screenshot({path:".local/"+role+width+".png"});
      }
      assert.ok(await page.$eval("[data-open-nav]",b=>getComputedStyle(b).color!=="rgb(255, 255, 255)"),"Mobile menu must be visible on a white bar");
      await page.click("[data-open-nav]");
      await page.waitForSelector('dialog[open] [data-app-nav]');
      await page.keyboard.press("Escape");
      await page.setViewport({width:1440,height:920});
      await page.click("[data-home-case]");
      await page.waitForSelector("[data-case-state=active]",{timeout:4000});
      assert.equal(!!await page.$("[data-case-new]"),role==="analyst");
      assert.match(await page.title(),/Engagement/);
      await page.goBack();
      await page.waitForSelector("[data-home-case]");
      if(role==="analyst"){
        await page.click("[data-home-case]");
        await page.waitForSelector(".caseList input");
        await page.type(".caseList input","Office",{delay:120});
        await page.click("[data-case-new]");
        await page.waitForSelector("input[name=task-name]",{timeout:5000});
        await page.goBack();
        await page.waitForSelector("[data-case-state=active]");
        assert.equal(await page.$eval(".caseList input",el=>el.value),"Office");
        await page.waitForFunction(()=>document.activeElement.hasAttribute("data-record"),{timeout:4000});
      }
      if(role==="analyst"){
        for(const route of ["/composer","/workspace","/files","/monitor","/assets"]){
          await page.goto(base+route);
          await page.waitForSelector(".caseList a",{timeout:4500});
          assert.equal(new URL(page.url()).pathname,"/engagements");
          assert.equal(new URL(page.url()).search,"","No engagement may be picked implicitly");
        }
      }
      assert.deepEqual(errors,[]);
      await page.close();
      console.log(role+" landing, responsive drawer, engagement and history OK");
    }
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1});
