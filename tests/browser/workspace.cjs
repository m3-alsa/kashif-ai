// Start with two equally named Nmap operations on the analyst's sample run.
const assert=require("node:assert/strict");
module.exports=async function workspace(page){
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:9000});
  const click=async s=>{await wait(s);await page.click(s);};
  const ids=()=>page.$$eval("[data-window]",els=>els.map(e=>e.dataset.window));
  await click("a[data-workspace]");
  await click('[data-pin="1"]');
  await click('[data-pin="3"]');
  const pinned=await ids();
  assert.equal(new Set(pinned).size,2);
  await click('[data-slot="0"] [data-tab="outputs"]');
  await click('[data-slot="1"] [data-tab="timeline"]');
  await click('[data-axis="service"]');
  await page.type('[aria-label="Find operations"]',"nuclei");
  assert.equal(await page.$$eval("[data-operation]",els=>els.length),1);
  assert.deepEqual(await ids(),pinned);
  await click("[data-clear]");
  await click('[data-sort="state"]');
  await click('[data-configure]');
  await click('[data-column="release"]');
  await click('[data-close-config]');
  await click('[data-save-layout]');
  await wait("[data-saved]");
  await page.reload({waitUntil:"domcontentloaded"});
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  await wait('[data-slot="0"] [data-tab="outputs"][aria-pressed=true]');
  await wait('[data-sort="release"]');
  assert.deepEqual(await ids(),pinned);
  for(const width of [1440,390]){
    await page.setViewport({width,height:940});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"workspace overflow "+width);
    if(process.env.CAPTURE_WORKSPACE==="1")await page.screenshot({
      path:"docs/.10x/reviews/d05-1-workspace-"+width+".png",fullPage:true});
  }
  await page.setViewport({width:1440,height:900});
  await click('[data-slot="0"] [data-tab="findings"]');
  await click('[data-slot="1"] [data-tab="status"]');
  await page.goBack();
  await wait('[data-slot="1"] [data-tab="timeline"][aria-pressed=true]');
  await page.goBack();
  await wait('[data-slot="0"] [data-tab="outputs"][aria-pressed=true]');
  await page.goForward();
  await page.goForward();
  await wait('[data-slot="1"] [data-tab="status"][aria-pressed=true]');
  assert.deepEqual(await ids(),pinned);
  console.log("D05.1: distinct pins, axes, filtering, saved layout, independent history and responsive views OK");
};
