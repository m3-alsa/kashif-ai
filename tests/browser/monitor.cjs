// Continue the synthetic draft journey in an isolated, signed-in analyst context.
const assert=require("node:assert/strict");
module.exports=async function monitor(page){
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:12000});
  const click=async s=>{await wait(s);await page.click(s);};
  const state=s=>wait('[data-monitor="'+s+'"]');
  const decide=async action=>{
    await click('.mTitle [data-action="'+action+'"]');
    await wait('dialog[open] textarea');
    // Insert in one browser event so typing latency does not consume the short sample.
    await page.focus('dialog[open] textarea');
    await page.keyboard.sendCharacter("Review sample checkpoints");
    await click('dialog[open] button[type=submit]:enabled');
    await page.waitForSelector("dialog[open]",{hidden:true,timeout:5000});
  };
  await click("[data-preview]:enabled");
  await click("[data-launch]");
  await state("running");
  await decide("pause");
  await state("paused");
  await page.reload({waitUntil:"networkidle0"});
  await state("paused");
  assert.equal(await page.$$eval("[data-position]",rows=>rows.length),3);
  await click('[data-position="3"] button');
  await wait('[data-details="3"] .mAttempt');
  const label=await page.$eval('[data-details="3"] .mAttempt strong',el=>el.textContent);
  assert.match(label,/Paused/,"Expected paused attempt, got "+label);
  await click(".mMetrics .ok");
  await wait(".mEmpty");
  await click(".mMetrics .all");
  await wait('.mMetrics .all[aria-pressed=true]');
  await page.type(".mFind input","nuclei");
  assert.equal(await page.$eval(".mFind input",e=>e.value),"nuclei");
  await page.waitForFunction(()=>new URL(location.href).searchParams.get("q")==="nuclei");
  assert.equal(await page.$$eval("[data-position]",rows=>rows.length),1);
  await click(".mMetrics .all");
  await click(".mTabs button:nth-child(2)");
  await wait(".mLog");
  assert.ok(await page.$eval(".mLog",el=>el.textContent.includes("Review sample checkpoints")));
  await click(".mTabs button:nth-child(3)");
  await wait(".mLog");
  await click(".mTabs button:first-child");
  await wait('[data-details="3"] .mAttempt');
  for(const width of [1440,1366]){
    await page.setViewport({width,height:930});
    assert.ok(await page.evaluate(()=>innerWidth>=document.documentElement.scrollWidth),"overflow "+width);
    if(process.env.CAPTURE_MONITOR==="1")await page.screenshot({
      path:"docs/.10x/reviews/d04-3-monitor-"+width+".png",fullPage:true});
  }
  await page.setViewport({width:1440,height:900});
  await decide("resume");
  await state("running");
  await decide("cancel");
  await state("cancelled");
  await wait(".mGap");
  await wait('[data-details="3"] .mAttempt');
  if(process.env.CAPTURE_MONITOR==="1")await page.screenshot({
    path:"docs/.10x/reviews/d04-3-cancelled-1440.png",fullPage:true});
  assert.ok(!await page.$("[data-action]"));
  console.log("D04.3 browser: sample, safe pause, reload, filters, decisions, events, resume and cancel OK");
};
