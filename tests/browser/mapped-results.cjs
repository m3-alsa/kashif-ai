// Exercise the manager's field mapping and exact saved revision without touching real evidence.
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174";
const id="00000000-0000-4000-8000-000000000067";
const list=items=>({items,total:items.length,next_cursor:null});
const trust=require("../../packages/reader-trust.json");
const entries=require("../../packages/reader-extensions.json").map(({id,spec})=>({id,...spec,digest:trust[id]}));
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",err=>errors.push(err.message));
    let source,draft;
    await page.setRequestInterception(true);
    page.on("request",req=>{
      const path=new URL(req.url()).pathname;
      if(!path.startsWith("/api/v1/"))return req.continue();
      const reader={id,source,code:"lab",name:"Review",version:1,active:true,health:{stale:true,readiness:"unknown"}};
      const route="readers/"+id+"/versions";
      const data={"auth/session":{user:{display_name:"Manager",role:"manager"},period_id:id},
        "reader-extensions":{entries},
        "auth/csrf":{csrf_token:"test"},readers:list([reader]),[route]:list(draft?[draft]:[]),["profiles/"+id]:draft};
      if(req.method()==="POST"&&path.slice(8)===route){
        draft={...JSON.parse(req.postData()),id,profile_id:id,revision:1,state:"draft",version:1};
        data[route]=draft;
      }
      return req.respond({status:200,contentType:"application/json",body:JSON.stringify(data[path.slice(8)]||list([]))});
    });
    const field=key=>'[data-map-field="'+key+'"]';
    async function edit(key,value){
      const node=await page.waitForSelector(field(key));
      await node.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      await node.click({clickCount:3});
      await page.keyboard.press("Backspace");
      await page.keyboard.sendCharacter(value);
      assert.equal(await node.evaluate(el=>el.value),value,key);
    }
    for(const fmt of ["installed","csv","json","jsonl","xml","yaml","txt","html","xlsx"]){
      source="mapped_"+fmt; draft=undefined;
      await page.goto(base+"/integrations/"+source+"?reader="+id+"&view=new");
      await page.waitForSelector(field("tool"));
      await edit("tool","Review App");
      if(fmt==="installed"){
        await page.waitForSelector("[data-adapter] option[value=office-2]");
        await page.select("[data-adapter]","office-2");
        assert.equal(await page.$eval("[data-stamp]",el=>el.textContent),trust["office-2"]);
      }
      await edit("address",["csv","txt","html","xlsx","installed"].includes(fmt)?"Device IP":"hosts[0].address");
      const selector={xlsx:"sheet",html:"table",txt:"separator"}[fmt];
      const config=fmt==="txt"?"tab":"2";
      if(selector)await page.select(field(selector),config);
      if(["json","yaml","xml"].includes(fmt))await edit("records","data.events");
      if(fmt==="xml")await edit("identifier","@id");
      await edit("level_high","Urgent");
      await edit("severity","title");
      assert.ok(await page.$eval("[data-save-profile]",el=>el.disabled));
      await edit("severity","risk");
      assert.equal(await page.$eval("[data-save-profile]",el=>el.disabled),false,fmt+" valid");
      await page.select(".appBar [data-language]","ar");
      await page.waitForSelector("html[lang=ar]");
      await page.setViewport({width:390,height:850});
      assert.ok(await page.$eval("[data-result-map]",el=>el.scrollWidth<=el.clientWidth+1));
      await page.click("[data-save-profile]");
      await page.waitForSelector("[data-profile-state=draft]").catch(async err=>{
        console.log(fmt,!!draft,errors,await page.evaluate(()=>document.body.innerText.slice(-500)));
        throw err;
      });
      assert.equal(draft.format,fmt==="installed"?"txt":fmt);
      if(fmt==="installed")assert.ok(draft.defaults.some(o=>o.key==="stamp"&&o.value===trust["office-2"]));
      if(selector)assert.ok(draft.defaults.some(o=>o.key===selector&&o.value===config));
      assert.deepEqual(draft.allowed_changes,[]);
      assert.ok(draft.defaults.some(o=>o.key==="level_high"&&o.value==="Urgent"));
      await page.click("[data-edit-profile]");
      await page.waitForSelector(field("tool"));
      assert.equal(await page.$eval(field("tool"),el=>el.value),"Review App");
      await page.setViewport({width:1366,height:900});
    }
    assert.deepEqual(errors,[]);
    console.log("Mapped results: eight formats, extension pin, invalid mapping, Arabic mobile, draft persistence OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
