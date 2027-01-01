// Submit synthetic XML in memory. Never choose a file from the user's device.
const assert=require("node:assert/strict");
module.exports=async function files(page){
  const wait=selector=>page.waitForSelector(selector,{visible:true,timeout:14000});
  const click=async selector=>{await wait(selector);await page.click(selector);};
  const submit="dialog[open] button[type=submit]";
  const size=page.viewport();
  await click("[data-files]");
  await click("[data-batch-new]");
  for(const [name,value] of Object.entries({reference:"Office-01",source:"Client archive",
        coverage:"Office",missing_reason:"Time not supplied"})){
    await page.type("dialog[open] [name="+name+"]",value);
  }
  await click(submit);
  await page.waitForFunction(()=>!document.querySelector("dialog[open]")&&new URL(location.href).searchParams.has("batch"));
  for(const number of [1,2]){
    await click("[data-upload]:enabled");
    await wait('dialog[open] input[type=file]');
    await page.$eval("dialog[open] input[type=file]",(input,n)=>{
      const files=new DataTransfer();
      files.items.add(new File(['<nmaprun><host><address addr="192.0.2.'+n+'"/><status state="up"/></host><host/></nmaprun>'],"office.xml",{type:"application/xml"}));
      input.files=files.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    },number);
    await click(submit);
    await wait('[data-selected="'+number+'"]');
    await wait('[data-outcome="verified"]');
  }
  // The selected reading mounts above the receipt list after the upload. Wait
  // for the native link to settle before clicking and verify the actual target.
  const first='[data-receipt="1"] a';
  await page.$eval(first,link=>link.scrollIntoView({block:"center"}));
  await page.locator(first).setTimeout(14000).click();
  await page.waitForFunction(selector=>document.querySelector(selector)?.href===location.href,{},first);
  await wait('[data-selected="1"]');
  await page.goBack();
  await wait('[data-selected="2"]');
  await click("[data-copy]");
  await wait("dialog[open] [name=reason]");
  await page.type("dialog[open] [name=reason]","Verify the working copy");
  await click(submit);
  await page.waitForFunction(()=>document.querySelectorAll('[data-outcome="verified"]').length===2);
  await page.reload();
  await wait('[data-selected="2"]');
  assert.equal((await page.$$("[data-receipt]")).length,2);
  for(const width of [1440,1366]){
    await page.setViewport({width,height:950});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"files overflow");
    if(width===1366)assert.ok(await page.$eval(".fileTable",el=>el.scrollWidth<=el.clientWidth &&
        el.scrollHeight<=el.clientHeight),"both short receipts should fit on a laptop");
    if(process.env.CAPTURE_FILES)await page.screenshot({path:"docs/.10x/reviews/d06-1-files-"+width+".png",fullPage:true});
  }
  if(size)await page.setViewport(size);
  await page.waitForFunction(()=>document.querySelector("[data-profile-choice]")?.options.length>1);
  const choice=await page.$eval("[data-profile-choice]",el=>el.options[1].value);
  await page.select("[data-profile-choice]",choice);
  await page.type("[data-read-reason]","Inspect saved report");
  await click("[data-start-reading]:enabled");
  await page.waitForSelector("[data-reading-state=partial]",{timeout:60000});
  await click("[data-observation] summary");
  await wait(".readField");
  assert.ok((await page.$eval(".readField code",el=>el.textContent)).includes("@addr"));
  await click("[data-compare]");
  await wait("[data-apply]");
  assert.ok(await page.$eval("[data-apply]",el=>el.disabled));
  await click("[data-comparison] input[type=checkbox]");
  await page.type("[data-comparison] textarea","One host incomplete. Preserve the gap.");
  await click("[data-close-comparison]");
  await click("[data-compare]");
  await wait("[data-apply]");
  assert.ok(await page.$eval("[data-apply]",el=>el.disabled),"new comparison needs fresh consent");
  assert.equal(await page.$eval("[data-comparison] textarea",el=>el.value),"");
  await click("[data-comparison] input[type=checkbox]");
  await page.type("[data-comparison] textarea","One host incomplete. Preserve the gap.");
  for(const width of [1440,1366]){
    await page.setViewport({width,height:950});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"reading overflow");
    if(process.env.CAPTURE_READINGS)await page.screenshot({path:"docs/.10x/reviews/d06-3-comparison-"+width+".png",fullPage:true});
  }
  if(size)await page.setViewport(size);
  await click("[data-apply]");
  await wait("[data-applied]");
  await page.reload({waitUntil:"domcontentloaded"});
  await wait("[data-applied]");
  console.log("D06.3 browser: verified copy, partial result, field locator, comparison, acceptance and reload OK");
  await click("[data-assets-link]");
  await wait("[data-asset-node]");
  assert.equal((await page.$$("[data-asset-node]")).length,1);
  assert.equal((await page.$$("[data-edge]")).length,0);
  await click("[data-citation]");
  await wait("[data-observation-detail]");
  await page.goBack();
  await wait("[data-citation]");
  await page.goBack();
  await wait("[data-applied]");
  await click(".evidence>a");
  await wait("[data-case-state=active]");
  console.log("D07.1 applied reading to asset, observation and back OK");
  console.log("D06.1: external batch, same names, back, working copy, reload and laptop layout OK");
};
