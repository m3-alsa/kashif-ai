// Use the synthetic receipts deposited by files.cjs. Drop the first accepted HTTP response only.
const assert=require("node:assert/strict");
module.exports=async function confirmation(page){
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:15000});
  const click=s=>page.locator(s).setTimeout(15000).click();
  const home=page.url();
  await click("a[data-tasks]");
  await click("[data-new-task]");
  await wait("input[name=task-name]");
  await page.type("[name=task-name]","Review archived inventory");
  await click("[data-add=nmap]");
  await wait("[name=sections]:enabled");
  const receipt=await page.$eval("select[name=sample]",s=>Array.from(s.options).find(o=>o.text.includes("#2 · office.xml")).value);
  await page.select("select[name=sample]",receipt);
  await click('[aria-label="Duplicate 1"]');
  await page.select("select[name=sample]",receipt);
  await page.select("[name=sections]","hosts_services");
  await click("[data-save-task]");
  await click("[data-preflight]");
  await wait("[data-confirm-task]:enabled");
  assert.equal((await page.$$("[data-blocked=false]")).length,2);
  const size=page.viewport();
  for(const width of [1440,390]){
    await page.setViewport({width,height:980});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"confirmation overflow");
    if(process.env.CAPTURE_CONFIRMATION)await page.screenshot({path:"docs/.10x/reviews/d06-4-confirm-"+width+".png",fullPage:true});
  }
  await page.setViewport(size);
  await page.evaluate(()=>{
    const original=window.fetch;
    window.fetch=async(...args)=>{
      const response=await original(...args);
      if(String(args[0]).endsWith("/confirm")&&response.status===202){
        window.fetch=original;
        throw new TypeError("Lost response");
      }
      return response;
    };
  });
  await click("[data-confirm-task]");
  await page.waitForFunction(()=>document.querySelector("[data-preflight]")?.innerText.includes("Check outcome"));
  await click("[data-preflight]");
  await page.waitForSelector("[data-monitor=partial]",{timeout:85000});
  await click("a[data-workspace]");
  await click('[data-pin="1"]');
  await click('[data-slot="0"] [data-tab="outputs"]');
  await wait("[data-open-reading]");
  const first=await page.$eval("[data-open-reading]",a=>a.href);
  await click('[data-pin="2"]');
  await click('[data-slot="1"] [data-tab="outputs"]');
  await wait('[data-slot="1"] [data-open-reading]');
  const second=await page.$eval('[data-slot="1"] [data-open-reading]',a=>a.href);
  assert.equal(new URL(first).searchParams.get("receipt"),receipt);
  assert.notEqual(new URL(first).searchParams.get("reading"),new URL(second).searchParams.get("reading"));
  await click('[data-slot="1"] [data-open-reading]');
  await wait('[data-reading-state=partial]');
  await page.goto(home);
  await wait("[data-case-state=active]");
  console.log("D06.4 browser: saved inputs, review, lost response, two linked readings and phone OK");
};
