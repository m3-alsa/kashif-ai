const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const bundle=require("./static-bundle.cjs");
const root=process.argv[2]||"apps/web/dist";
const wrap=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const origin="http://127.0.0.1:4174",errors=[],actions=[];
    const rows=["worker","broker","local_model"].map((kind,i)=>({
      id:"item"+i,code:["foundation.samples","foundation.broker","assistant.local"][i],
      kind,release:"1",active:i!==2,stale:i===2,version:4,contract_version:1,
      control:["restart_worker","reconnect_broker"][i],control_state:"idle",
      measured_at:null,readiness:i===2?"unknown":"ready"
    }));
    let role="manager";
    page.on("pageerror",e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const u=new URL(r.url());
      if(u.origin!==origin)return r.abort();
      if(!u.pathname.startsWith("/api/v1/"))return bundle(r,root,"/components");
      const path=u.pathname.slice(8),row=rows.find(c=>path.split("/")[1]===c.id);
      let data=({"auth/session":{user:{role,display_name:"QA"},period_id:"period"},"auth/csrf":{csrf_token:"fixture"},
        components:wrap(rows),diagnostics:{pending:0,stale_leases:0,unconfirmed:0,committed_effects:0}})[path]??wrap([]);
      if(path.endsWith("/settings"))data={history:[],version:row.version,values:[],defaults:[]};
      if(r.method()!=="GET"){
        actions.push([path,r.method(),r.headers()["x-period-id"],r.headers()["x-expected-version"],JSON.parse(r.postData()).reason]);
        row.version++;row.control_state="pending";row.requested_at=new Date().toISOString();data=row;
      }
      return r.respond({contentType:"application/json",body:JSON.stringify(data)});
    });
    const wait=s=>page.waitForSelector(s,{timeout:9000,visible:true});
    await page.setViewport({width:1400,height:900});
    for(const [i,c] of rows.slice(0,2).entries()){
      await page.goto(origin+"/components?id="+c.id);
      await wait("[data-service-control]");
      await page.click("[data-service-control]");
      await wait("[data-approve-control]");
      assert.equal(actions.length,i);
      await page.click("[data-approve-control]");
      await wait('[data-control-state="pending"]');
      assert.deepEqual(actions[i],["components/"+c.id,"PUT","period","4",c.control]);
      c.control_state="observed";
      await wait('[data-control-state="observed"]');
    }
    await page.goto(origin+"/components?status=unknown");
    await wait("[data-components]");
    assert.equal(await page.$('[data-source="local_model"]'),null);
    await page.goto(origin+"/components?status=disabled");
    await wait('[data-source="local_model"] [data-health="disabled"]');
    role="analyst";
    await page.goto(origin+"/components?id=item0");
    await wait(".console [role=alert]");
    assert.equal(await page.$("[data-service-control]"),null);
    assert.equal(actions.length,2);
    assert.deepEqual(errors,[]);
    console.log("Component controls confirmation, version, refresh, disabled filter and role OK");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
