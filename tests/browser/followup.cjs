const assert=require("node:assert/strict");

// Run with node tests/browser/followup.cjs. Two attempts deliberately share one file.
if(require.main===module){
  const {readingLink,selectReading}=require("../../apps/web/src/features/workspace/navigation.ts");
  const board={id:"engagement",period_id:"assignment"};
  const file={id:"receipt",batch_id:"batch",name:"private-name.xml"};
  const row={id:"operation",file,sample:false,attempts:[
    {id:"second",reading_id:"newer"},{id:"first",reading_id:"older"}]};
  const history=[{id:"older",attempt_id:"first",receipt_id:"receipt"},
    {id:"newer",attempt_id:"second",receipt_id:"receipt"}];
  for(const attempt of row.attempts){
    const link=readingLink(board,row,attempt.id);
    const url=new URL(link,"http://localhost");
    assert.equal(url.pathname,"/files");
    assert.ok(!link.includes(file.name));
    assert.equal(url.searchParams.get("period"),board.period_id);
    assert.equal(url.searchParams.get("attempt"),attempt.id);
    assert.equal(selectReading(history,url.searchParams).id,attempt.reading_id);
    url.searchParams.set("receipt","wrong-receipt");
    assert.equal(selectReading(history,url.searchParams),undefined);
    url.searchParams.set("receipt",file.id);
    url.searchParams.set("attempt","unrelated");
    assert.equal(selectReading(history,url.searchParams),undefined);
    url.searchParams.delete("reading");
    assert.equal(selectReading(history,url.searchParams),undefined);
  }
  assert.equal(readingLink(board,{...row,sample:true},"second"),undefined);
  assert.equal(readingLink(board,row,"absent"),undefined);
  assert.equal(readingLink(board,{...row,file:null},"second"),undefined);
  console.log("C08 two attempts on one receipt, stale attempt and training isolation OK");
}

// Continue confirmation.cjs from the second of two partial readings for one receipt.
module.exports=async function followup(page){
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:15000});
  const click=s=>page.locator(s).setTimeout(15000).click();
  const id=()=>new URL(page.url()).searchParams.get("reading");
  const second=id();
  await wait('[data-partial-notice]');
  assert.ok(!await page.$("[data-applied]"));
  await click("[data-compare]");
  await wait("[data-apply]:disabled");
  await page.goBack();
  const link='[data-slot="1"] [data-open-reading]';
  await wait(link);
  await wait('[data-mode="files"][aria-pressed=true]');
  await page.waitForFunction(s=>document.activeElement===document.querySelector(s),{},link);
  assert.equal(await page.$$eval('[data-tab="findings"]',els=>els.length),0);
  await page.type('[aria-label="Find operations"]',"inline.xml");
  await page.waitForFunction(()=>new URL(location.href).searchParams.get("q")==="inline.xml");
  await click(".wMetrics .gap");
  await wait('.wMetrics .gap[aria-pressed=true]');
  const before=page.url();
  const rows=await page.$$eval("[data-operation]",els=>els.map(el=>el.dataset.operation));
  assert.equal(rows.length,2);
  const target='[data-operation="'+rows[1]+'"] [data-row-reading]';
  await click(target);
  await wait('[data-reading-state="partial"]');
  assert.equal(id(),second);
  await wait('[data-reading-id="'+second+'"]');
  assert.ok(!await page.$("[data-applied]"));
  await page.goBack();
  await wait(target);
  assert.equal(page.url(),before);
  await page.waitForFunction(s=>document.activeElement===document.querySelector(s),{},target);
  assert.equal(await page.$eval('[aria-label="Find operations"]',el=>el.value),"inline.xml");
  await wait('[data-slot="1"] [data-tab="outputs"][aria-pressed=true]');
  await click('[data-slot="1"] .wFoot a');
  await wait('[data-details="2"] [data-monitor-reading]');
  const href=await page.$eval('[data-details="2"] [data-monitor-reading]',a=>a.href);
  assert.equal(new URL(href).searchParams.get("reading"),second);
  await click('[data-details="2"] [data-monitor-reading]');
  await wait('[data-reading-id="'+second+'"]');
  await page.goBack();
  await wait('[data-details="2"] [data-monitor-reading]');
  await page.waitForFunction(()=>document.activeElement.hasAttribute("data-monitor-reading"));
  await click('[data-details="2"] [data-attempt-link]');
  await wait('[data-window="'+rows[1]+'"] [data-open-reading]');
  const direct=await page.$eval('[data-window="'+rows[1]+'"] [data-open-reading]',a=>a.href);
  assert.equal(new URL(direct).searchParams.get("reading"),second);
  console.log("C08 direct attempt, explicit partial consent, workspace filters, focus and monitor links OK");
};
