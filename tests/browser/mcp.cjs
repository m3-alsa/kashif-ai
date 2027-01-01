// No model connection. Simulate the approved reader's separate stdio session.
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const puppeteer=require("puppeteer");
const origin=process.env.WEB_ORIGIN;
const period=randomUUID(),token=randomUUID();
const assignment={period_id:randomUUID(),display_name:"Dana",reference:"Office",engagement_id:randomUUID()};
const grant={id:randomUUID(),...assignment,resources:["outcome"],state:"probe",read_tested:false,
  host:null,host_version:null,protocol:null,last_used_at:null,expires_at:new Date(Date.now()+1800000).toISOString()};
const data={ready:false,enabled:false,model_release:"Local A",assignments:[assignment],grants:[],
  example:{outcome:{unique:23,repeated:7,context:5,rejected:6,unexpected:"NEVER_RENDER"},
    findings:{severity:{critical:10,high:13,medium:0,low:0,info:0,unknown:0},
      verdict:{pending:13,potential:10,confirmed:0,false_positive:0,inconclusive:0}}}};
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    for(const role of ["analyst","reviewer","manager"]){
      const page=await browser.newPage(),calls=[],errors=[],writes=[];
      await page.setViewport({width:1280,height:800});
      const wait=s=>page.waitForSelector(s,{visible:true,timeout:5000});
      const click=async s=>{await wait(s);await page.click(s);};
      page.on("pageerror",e=>errors.push(e.message));
      page.on("dialog",d=>d.accept());
      await page.setRequestInterception(true);
      page.on("request",r=>{
        const path=new URL(r.url()).pathname;
        if(!path.startsWith("/api/v1/"))return r.continue();
        const route=path.slice(8);
        const reply=body=>r.respond({status:200,contentType:"application/json",body:JSON.stringify(body)});
        if(route.startsWith("mcp")){
          calls.push(route);
          assert.equal(r.headers()["x-period-id"],period);
          if(r.method()==="GET")return reply(data);
          const key=r.headers()["idempotency-key"];
          assert.equal(r.headers()["x-csrftoken"],"csrf");
          assert.ok(key);writes.push(key);
          const body=JSON.parse(r.postData());
          if(route==="mcp"){
            assert.deepEqual(body,{period_id:assignment.period_id,minutes:30,resources:["outcome"]});
            if(writes.length===1)return r.abort("failed");
            assert.equal(key,writes[0]);
            data.grants.push(grant);
            return reply({id:grant.id,token});
          }
          if(route==="mcp/"+grant.id+"/activate"){
            assert.deepEqual(body,{reviewed:true});
            grant.state="active";return reply({id:grant.id});
          }
          assert.equal(route,"mcp/"+grant.id+"/revoke");
          assert.deepEqual(body,{});
          grant.state="revoked";return reply({id:grant.id});
        }
        return reply(({"auth/session":{user:{role,display_name:role},period_id:period},"auth/csrf":{csrf_token:"csrf"}})[route]??
          {items:[],total:0,next_cursor:null});
      });
      await page.evaluateOnNewDocument(()=>localStorage.setItem("kashif.theme.v1","light"));
      await page.goto(origin+"/settings",{waitUntil:"networkidle2"});
      assert.deepEqual(calls,[]);
      if(role!=="manager"){
        await wait("[data-settings-denied]");
        assert.equal(await page.$("[data-mcp]"),null);
      }else{
        await click("[data-mcp] summary");
        await wait("[data-mcp-preview]");
        assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),"light");
        assert.equal(await page.$("[data-mcp] textarea,[data-mcp] input[type=url]"),null);
        assert.doesNotMatch(await page.$eval("[data-mcp-preview]",el=>el.innerText),/NEVER_RENDER/);
        await page.select("[data-mcp] [name=period_id]",assignment.period_id);
        await page.select("[data-mcp] [name=minutes]","30");
        await click("[data-mcp] input[value=outcome]");
        assert.ok(await page.$("[data-mcp-issue]:disabled"));
        await click("[data-mcp] input[value=findings]");
        await wait("[data-mcp-severity]");
        assert.match(await page.$eval("[data-mcp-total]",e=>e.innerText),/23/);
        await click("[data-mcp] input[value=findings]");
        await click("[data-mcp] input[value=outcome]");
        assert.equal(await page.$("[data-mcp-severity]"),null);
        await click("[data-mcp-issue]");
        await click("[data-mcp-retry]");
        await wait("[data-mcp-token]");
        assert.equal(await page.$eval("[data-mcp-token]",e=>e.value),token);
        assert.equal(await page.evaluate(key=>JSON.stringify([localStorage,sessionStorage]).includes(key),token),false);
        await click("[data-mcp-dismiss]");
        assert.equal(await page.$("[data-mcp-token]"),null);
        await wait("[data-mcp-state=probe]");
        assert.equal(await page.$("[data-mcp-activate]"),null);
        Object.assign(grant,{host:"LM Studio",host_version:"0.3.25",protocol:"2025-06-18",read_tested:true});
        await click("[data-mcp-refresh]");
        await wait("[data-mcp-read]");
        assert.match(await page.$eval("[data-mcp-state]",e=>e.innerText),/LM Studio/);
        assert.equal((await page.$$("[data-mcp-read] li[data-done=true]")).length,2);
        assert.equal(await page.$("[data-mcp-activate]"),null);
        grant.state="verified";
        await click("[data-mcp-refresh]");
        await wait("[data-mcp-state=verified]");
        assert.equal((await page.$$("[data-mcp-read] li[data-done=true]")).length,3);
        assert.equal(await page.$("[data-mcp-activate]:enabled"),null);
        data.enabled=data.ready=true;
        await click("[data-mcp-refresh]");
        await wait("[data-mcp-reviewed]");
        assert.ok(await page.$("[data-mcp-activate]:disabled"));
        await click("[data-mcp-reviewed]");
        await click("[data-mcp-activate]:enabled");
        await wait("[data-mcp-state=active]");
        await page.select(".appBar [data-language]","ar");
        await page.evaluate(()=>document.documentElement.dataset.theme="dark");
        await page.setViewport({width:390,height:844});
        assert.match(await page.$eval("[data-mcp]",e=>e.innerText),/تفويض/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await click("[data-mcp-stop]");
        await wait("[data-mcp-state=revoked]");
        assert.equal(await page.$("[data-mcp-stop]"),null);
        assert.equal(new Set(writes).size,3);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log("PASS MCP manager scope, synthetic preview, replay, probe, manual activation, RTL and stop");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
