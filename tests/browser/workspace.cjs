// Start with two equally named Nmap operations on the analyst's sample run.
const assert=require("node:assert/strict");
module.exports=async function workspace(page){
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:9000});
  // Live refresh can replace a sortable header between lookup and the click.
  const click=s=>page.locator(s).setTimeout(9000).click();
  const ids=()=>page.$$eval("[data-window]",els=>els.map(e=>e.dataset.window));
  await click("a[data-workspace]");
  await wait('[data-mode="training"][aria-pressed=true]');
  assert.equal(await page.$$eval("[data-row-reading]",els=>els.length),0);
  assert.equal(await page.$eval(".wMetrics .all strong",el=>el.textContent),"3");
  await click('[data-pin="1"]');
  await wait('[data-slot="0"]');
  await click('[data-pin="3"]');
  await wait('[data-slot="1"]');
  const pinned=await ids();
  assert.equal(new Set(pinned).size,2);
  await click('[data-slot="0"] [data-tab="outputs"]');
  await click('[data-slot="1"] [data-tab="timeline"]');
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  await click('[data-axis="service"]');
  await wait('[data-axis="service"][aria-pressed=true]');
  await page.type('[aria-label="Find operations"]',"nuclei");
  assert.equal(await page.$eval('[aria-label="Find operations"]',e=>e.value),"nuclei");
  assert.equal(await page.$$eval("[data-operation]",els=>els.length),1);
  assert.deepEqual(await ids(),pinned);
  await click("[data-clear]");
  await click('[data-sort="state"]');
  await click('[data-configure]');
  await click('[data-column="release"]');
  await click('[data-close-config]');
  await click('[data-save-layout]');
  await wait("[data-saved]");
  // Remove URL selectors so the saved layout is the only source of panel identities.
  const fresh=new URL(page.url());
  fresh.searchParams.delete("panes");
  await page.goto(fresh.href,{waitUntil:"domcontentloaded"});
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  await wait('[data-slot="0"] [data-tab="outputs"][aria-pressed=true]');
  await wait('[data-sort="release"]');
  assert.deepEqual(await ids(),pinned);
  for(const width of [1440,1280,1366]){
    await page.setViewport({width,height:940});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"workspace overflow "+width);
    assert.ok(await page.evaluate(()=>[".wCrumb .wGrow",".wSummary .wGrow",".wTools select"].every(
      selector=>document.querySelector(selector).getBoundingClientRect().width>=120)),"collapsed context or task filter "+width);
    if(process.env.CAPTURE_WORKSPACE==="1")await page.screenshot({
      path:"docs/.10x/reviews/d05-1-workspace-"+width+".png",fullPage:true});
  }
  // A compact laptop window uses the single-panel switch. Wider layouts show both.
  assert.ok(await page.$$eval("[data-window]",panes=>panes.length===2&&panes.every(p=>p.offsetWidth>0)));
  await page.setViewport({width:1200,height:800});
  await click('[data-pane="1"]');
  await wait('[data-pane="1"][aria-pressed=true]');
  await click('[data-expand]');
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  if(process.env.CAPTURE_WORKSPACE==="1")await page.screenshot({
    path:"docs/.10x/reviews/d05-1-detail-1200.png",fullPage:true});
  await page.goBack();
  await wait('[data-operation]');
  await page.setViewport({width:1440,height:900});
  await click('[data-slot="0"] [data-tab="findings"]');
  await wait('[data-slot="0"] [data-tab="findings"][aria-pressed=true]');
  await click('[data-slot="1"] [data-tab="status"]');
  await wait('[data-slot="1"] [data-tab="status"][aria-pressed=true]');
  await page.goBack();
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  await page.goBack();
  await wait('[data-slot="0"] [data-tab="outputs"][aria-pressed=true]');
  await page.goForward();
  await wait('[data-slot="0"] [data-tab="findings"][aria-pressed=true]');
  await page.goForward();
  await wait('[data-slot="1"] [data-tab="status"][aria-pressed=true]');
  assert.deepEqual(await ids(),pinned);
  const link=await page.$eval('[data-slot="0"] a[target="_blank"]',el=>el.href);
  const detail=await page.browserContext().newPage();
  try{
    await detail.setViewport({width:1366,height:768});
    await detail.goto(link);
    await detail.waitForSelector('[data-window="'+pinned[0]+'"]');
    assert.equal(await detail.$$eval("[data-window]",els=>els.length),1);
  }finally{
    await detail.close();
    await page.bringToFront();
  }
  await wait('[data-slot="1"]');
  assert.deepEqual(await ids(),pinned);
  console.log("D05.1: distinct pins, axes, filtering, saved layout, separate tab, history and responsive views OK");
};
