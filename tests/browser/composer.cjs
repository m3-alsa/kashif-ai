// An assigned analyst in the disposable engagement fixture. No customer files.
const assert=require("node:assert/strict");

module.exports=async function composer(page){
  const wait=selector=>page.waitForSelector(selector,{visible:true,timeout:9000});
  const click=async selector=>{await wait(selector);await page.click(selector);};
  const rows=()=>page.$$eval("[data-row]",items=>items.map(el=>el.dataset.row));
  const value=selector=>page.$eval(selector,e=>e.value);
  const link=async()=>{
    const sample=await page.$eval("[name=sample]",el=>el.querySelector("[data-sample]").value);
    await page.select("[name=sample]",sample);
  };
  await click("a[data-tasks]");
  await click("[data-new-task]");
  await wait("input[name=task-name]");
  await page.type("input[name=task-name]","Office evidence review");
  await page.select("[name=policy]","continue_independent");
  await click("[data-add=nmap]");
  await wait("[name=sections]:enabled");
  await link();
  await click('[aria-label="Duplicate 1"]');
  assert.equal(await value("[name=sample]"),"");
  await link();
  await page.select("[name=sections]","hosts_services");
  await click(".cRow .cPick");
  assert.equal(await value("[name=sections]"),"hosts");
  assert.ok(await page.$("[name=preserve_source]:disabled"));
  await click("[data-add=nuclei]");
  await link();
  await click("[name=after-1]");
  const ids=await rows();
  assert.equal(new Set(ids).size,3);
  await page.focus('[aria-label="Move up 3"]');
  await page.keyboard.press("Enter");
  const order=[ids[0],ids[2],ids[1]];
  assert.deepEqual(await rows(),order);
  await click(".cRow .cPick");
  assert.ok(await page.$("[name=after-2]:disabled"),"cycle allowed");
  await page.goBack();
  await click("[data-keep]");
  await click("[data-save-task]");
  await wait(".cActions");
  await page.waitForFunction(()=>document.querySelector(".cActions")?.innerText.includes("Saved"),{timeout:10000});
  await page.reload({waitUntil:"networkidle0"});
  await wait("[data-composer]");
  assert.deepEqual(await rows(),order);
  await click('[data-row="'+ids[1]+'"] .cPick');
  assert.equal(await value("[name=sections]"),"hosts_services");
  await page.select("[name=policy]","stop_remaining");
  await click("[data-save-task]");
  await page.waitForFunction(()=>document.querySelector(".cActions")?.innerText.includes("v2"),{timeout:10000});
  assert.equal(await value("[name=sections]"),"hosts_services","lost active row on save");
  for(const width of [1440,390]){
    await page.setViewport({width,height:920});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
    if(process.env.CAPTURE_COMPOSER==="1")await page.screenshot({
      path:"docs/.10x/reviews/d04-2-composer-"+width+".png",fullPage:true});
  }
  await page.setViewport({width:1440,height:900});
  console.log("D04.2 browser: clone, pin, override, keyboard, cycle, guard, save, reload and update OK");
};
