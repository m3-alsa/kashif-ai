// Temporary test identities only. Exercise the manager journey in the built app.
const assert = require("node:assert/strict");
module.exports = async function engagements(page) {
  const wait = selector=>page.waitForSelector(selector,{visible:true,timeout:8000});
  const click = async selector=>{await wait(selector); await page.click(selector);};
  const field = key=>'dialog[open] [name="'+key+'"]';
  const fill = (key,value)=>page.type(field(key),value);
  async function act(name,values={}) {
    await click('[data-case-action="'+name+'"]');
    await wait("dialog[open]");
    for(const [key,value] of Object.entries(values)) await fill(key,value);
    await click("dialog[open] button[type=submit]");
    await page.waitForSelector("dialog[open]",{hidden:true,timeout:8000});
    await wait("[data-loaded]");
  }
  await click('a[href="/engagements"]');
  await act("createClient",{name:"Cedar Trading",reference:"CED-01"});
  await act("grant",{contract_ref:"CTR-2026",grantor:"Operations",scope:"Office"});
  await act("createEngagement",{name:"Annual review",reference:"ENG-01"});
  assert.ok(await page.$eval('[data-case-action=activate]',e=>e.disabled));
  await act("addScope",{exclusions:"Finance"});
  await act("analyst",{reason:"Initial staffing"});
  await act("reviewer",{reason:"Independent review"});
  await wait("[data-case-action=activate]:enabled");
  for (const width of [1440,390]) {
    await page.setViewport({width,height:930});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow "+width);
    if(process.env.CAPTURE_ENGAGEMENTS==="1")
      await page.screenshot({path:"docs/.10x/reviews/d03-3-engagements-"+width+".png",fullPage:true});
  }
  await page.setViewport({width:1440,height:900});
  await act("activate");
  await wait("[data-case-state=active]");
  await page.reload({waitUntil:"networkidle0"});
  await wait("[data-case-state=active]");
  await act("revoke",{reason:"End contract"});
  await wait("[data-permit=revoked]");
  await act("cancelEngagement",{reason:"Cancelled by client"});
  await wait("[data-case-state=cancelled]");
  console.log("D03.3 browser: customer, grant, scope, staff, activate, reload, revoke, cancel OK");
};
