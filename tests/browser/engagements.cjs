// Temporary test identities only. Exercise the manager journey in the built app.
const assert = require("node:assert/strict");
module.exports = async function engagements(page,analyst,reviewer) {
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
  for (const width of [1440,1366]) {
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
  if(process.env.CAPTURE_ROLES==="1"){
    await page.click('.appBrand a');
    await wait('[data-dashboard=manager] [data-home-case]');
    await page.screenshot({path:".local/manager-real.png"});
    await page.goBack();
    await wait("[data-case-state=active]");
  }
  const ctx=await page.browser().createBrowserContext();
  const staff=await ctx.newPage();
  await staff.setViewport({width:1366,height:768});
  const received=new Set();
  const debug=await staff.createCDPSession();
  await debug.send("Network.enable");
  debug.on("Network.webSocketFrameReceived",({response})=>{
    received.add(JSON.parse(response.payloadData).type);
  });
  try {
    await staff.goto(new URL("/engagements",page.url()).href,{waitUntil:"networkidle0"});
    await staff.type('[name=login]',"case-analyst");
    await staff.type('[name=password]',analyst);
    await staff.click('button[type=submit]');
    await staff.waitForSelector(".caseList a");
    await staff.click(".caseList a");
    await staff.waitForSelector("[data-case-state=active]");
    assert.ok(!await staff.$("[data-case-action]"));
    assert.ok(await staff.$eval(".caseBlock",el=>el.textContent.includes("Finance")));
    await staff.waitForSelector('a[data-pinned]');
    await require("./files.cjs")(staff);
    await require("./confirmation.cjs")(staff);
    // Exercise the real scoped dashboard and reviewer link before the synthetic run.
    const reviewerContext=await page.browser().createBrowserContext();
    try{
      const review=await reviewerContext.newPage();
      await review.setViewport({width:1440,height:950});
      await review.goto(new URL("/",page.url()).href,{waitUntil:"networkidle2"});
      await review.waitForSelector("[name=login]");
      await review.type("[name=login]","case-reviewer");
      await review.type("[name=password]",reviewer);
      await review.click("button[type=submit]");
      await review.waitForSelector("[data-dashboard=reviewer] [data-home-task]");
      assert.equal(await review.$("[data-home-create]"),null);
      if(process.env.CAPTURE_ROLES==="1") await review.screenshot({path:".local/reviewer-real.png"});
      await review.click("[data-home-case]");
      await review.waitForSelector("[data-case-state=active]");
      assert.equal(await review.$("[data-case-new]"),null);
    }finally{await reviewerContext.close();}
    await staff.bringToFront();
    await staff.waitForSelector("[data-case-state=active]");
    if(process.env.CAPTURE_ROLES==="1"){
      await staff.setViewport({width:1440,height:950});
      await staff.click('.appBrand a');
      await staff.waitForSelector('[data-dashboard=analyst] [data-home-task]');
      await staff.screenshot({path:".local/analyst-real.png"});
      await staff.goBack();
      await staff.waitForSelector("[data-case-state=active]");
    }
    await require("./composer.cjs")(staff);
    await require("./monitor.cjs")(staff);
    await require("./workspace.cjs")(staff);
    await staff.waitForSelector('[data-link="Live"]',{timeout:12000});
    await staff.click("[data-bell]");
    const selector='[data-notice="sample_cancelled"]';
    await staff.waitForSelector(selector);
    await staff.click(selector+' [data-read]');
    await staff.waitForSelector(selector+'[data-unread="false"]');
    if(process.env.CAPTURE_LIVE==="1"){
      for(const width of [1440,1366]){
        await staff.setViewport({width,height:940});
        assert.ok(await staff.$eval(".liveInbox",d=>d.scrollWidth<=d.clientWidth),"inbox overflow");
        await staff.screenshot({path:"docs/.10x/reviews/d05-2-inbox-"+width+".png"});
      }
    }
    await staff.keyboard.press("Escape");
    await staff.waitForFunction(()=>document.activeElement.hasAttribute("data-bell"));
    assert.ok(received.has("ready")&&received.has("event")&&received.has("invalidate"),
      "Missing websocket frames "+[...received].join(","));
    console.log("D05.2: real socket ready/event/invalidate, persisted read, focus and responsive inbox OK");
    await page.bringToFront();
    await wait("[data-case-state=active]");
    await require("./components.cjs")(page);
    await click("a[data-tasks]");
    await click("[data-task=cancelled]");
    await wait("[data-monitor=cancelled]");
    assert.ok(!await page.$("[data-action]"));
    await page.goBack();
    await click("[data-task=draft]");
    await wait("[data-composer]");
    assert.ok(!await page.$("[data-save-task],[data-add]"),"manager edit controls");
    assert.equal(await page.$$eval("[data-row]",items=>items.length),3);
    await page.goBack();
    await wait("[data-task]");
    await page.goBack();
    await wait("[data-case-state=active]");
    await act("revoke",{reason:"End contract"});
    await wait("[data-permit=revoked]");
    await staff.bringToFront();
    await staff.waitForSelector('main [role=alert]',{timeout:20000});
    await staff.click("[data-bell]");
    await staff.waitForFunction(()=>document.querySelector(".liveInbox").textContent.includes("No notifications"));
    assert.ok(!await staff.$("[data-notice]"),"stale notices");
    assert.ok(!await staff.$("[data-case-state],[data-composer],[data-monitor],[data-window],[data-operation]"));
  } finally {
    await ctx.close();
    await page.bringToFront();
  }
  await act("cancelEngagement",{reason:"Cancelled by client"});
  await wait("[data-case-state=cancelled]");
  console.log("D03.3 browser: customer, grant, scope, staff, activate, reload, revoke, cancel OK");
};
