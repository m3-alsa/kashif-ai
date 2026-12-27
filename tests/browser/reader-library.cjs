const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const puppeteer=require("puppeteer");
const base=process.env.WEB_ORIGIN||"http://127.0.0.1:4174";
const list=items=>({items,total:items.length,next_cursor:null});
const source="mapped_csv",pkg=require("../../packages/reader-contracts.json")[source];
const profile={...pkg,defaults:pkg.defaults.map(p=>p.key==="tool"?{...p,value:"Review Office"}:p),
  id:"draft",revision:3,profile_id:"alpha",version:1,state:"published",reason:"internal decision"};
const reader={id:"alpha",code:"a",name:"Alpha",source,active:true,version:1,health:{stale:false,readiness:"ready"}};
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[];
    let saved;
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request",req=>{
      const path=new URL(req.url()).pathname;
      if(!path.startsWith("/api/v1/"))return req.continue();
      if(req.method()==="POST"&&path.endsWith("readers/alpha/versions")){
        saved=JSON.parse(req.postData());
        return req.respond({status:201,contentType:"application/json",body:JSON.stringify(profile)});
      }
      const routes={"auth/session":{user:{role:"manager",display_name:"Manager"},period_id:"s"},
        readers:list([reader,{...reader,id:"beta",name:"Beta",active:false}]),
        "readers/alpha/versions":list([profile,{...profile,id:"old",state:"retired",revision:2}]),
        "profiles/draft":profile,components:list([{id:"c",reader_id:"alpha",kind:"reader"}]),
        "components/c/measurements":list([{measured_at:"2026-10-05T12:00:00Z",readiness:"ready"}])};
      return req.respond({status:200,contentType:"application/json",body:JSON.stringify(routes[path.slice(8)]||list([]))});
    });
    await page.goto(base+"/integrations/"+source+"?reader=alpha&revision=draft");
    await page.waitForSelector("[data-export-profile]");
    await page.select("[data-filter-reader]","enabled");
    assert.ok(!(await page.$eval(".rList",el=>el.innerText)).includes("Beta"));
    await page.select("[data-filter-revision]","published");
    assert.equal((await page.$$("[data-revision]")).length,1);
    await page.click("[data-reader-checks] summary");
    await page.waitForSelector("[data-check-state=ready]");
    const raw=await page.$eval("[data-export-profile]",el=>decodeURIComponent(el.href.split(",").slice(1).join(",")));
    assert.deepEqual(JSON.parse(raw),{...pkg,defaults:profile.defaults});
    await page.click("[data-derive]");
    await page.waitForSelector("[data-map-field=tool]");
    const load=async text=>page.$eval(".kitPicker input",(el,text)=>{
      const files=new DataTransfer();
      files.items.add(new File([text],"mapping.json",{type:"application/json"}));
      el.files=files.files;
      el.dispatchEvent(new Event("change",{bubbles:true}));
    },text);
    for(const invalid of [JSON.stringify({...pkg,script:"bad"}),JSON.stringify({...pkg,contract_version:88}),
                           raw.replace("{",'{"format":"bad",')]){
      await load(invalid);
      await page.waitForSelector(".kitRejected");
      assert.equal(await page.$("[data-loaded-file]"),null);
    }
    await load(raw);
    await page.waitForSelector("[data-loaded-file]");
    assert.equal(await page.$eval("[data-map-field=tool]",el=>el.value),"Review Office");
    await page.click("[data-save-profile]");
    await page.waitForSelector("[data-profile-state=published]");
    assert.deepEqual(saved,JSON.parse(raw));
    const python=process.platform==="win32"?".venv/Scripts/python.exe":".venv/bin/python";
    execFileSync(python,["-B","-c",`
import json,sys
sys.path.insert(0,"apps/server")
from evidence.reader import parse
def read(spec):
    opts={p["key"]:p["value"] for p in spec["defaults"]}
    return parse("mapped_csv",b"host,id,title,risk\\nhost.test,T01,Review,high",opts)
original,restored=map(read,json.load(sys.stdin))
assert original==restored and original["rows"][0]["fields"]["tool"]=="Review Office"
`],{input:JSON.stringify([profile,saved])});
    assert.deepEqual(errors,[]);
    console.log("R09: revision filters, check history, settings round trip, unsupported or duplicate keys rejected");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
