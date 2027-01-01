// Use the synthetic batch deposited by files.cjs. Drop accepted upload and confirmation replies.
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
  assert.equal(await page.$("[data-sample]"),null);
  await click("[data-browse-receipts]");
  await page.waitForFunction(()=>[...document.querySelectorAll("[name=receipt] option")].some(o=>o.text.includes("#2 · office.xml")));
  const previous=await page.$eval("[name=receipt]",s=>Array.from(s.options).find(o=>o.text.includes("#2 · office.xml")).value);
  await page.select("[name=receipt]",previous);
  await wait("[data-copy-state=verified]");
  await click('[aria-label="Duplicate 1"]');
  await wait("[name=sections]:enabled");
  await page.select("[name=sections]","hosts_services");
  await click("[data-browse-receipts]");
  await click("[data-inline-upload]");
  const submit="dialog[open] button[type=submit]";
  await wait("dialog[open] input[type=file]");
  await page.$eval("dialog[open] input[type=file]",input=>{
    const files=new DataTransfer();
    files.items.add(new File(['<nmaprun><host><address addr="192.0.2.3"/><status state="up"/></host><host/></nmaprun>'],
      "inline.xml",{type:"application/xml"}));
    input.files=files.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
    const original=window.fetch;
    window.fetch=async(...args)=>{
      const response=await original(...args);
      if(String(args[0]).endsWith("/receipts")&&args[1]?.method==="POST"&&response.ok){
        window.fetch=original;
        throw new TypeError("Lost upload response");
      }
      return response;
    };
  });
  await click(submit);
  await wait("dialog[open] [role=alert]");
  await click(submit);
  await wait("[data-copy-state=missing]");
  const receipt=await page.$eval("[data-linked-receipt]",el=>el.dataset.linkedReceipt);
  assert.notEqual(receipt,previous);
  assert.equal(await page.$eval("[name=sections]",e=>e.value),"hosts_services");
  await click("[data-save-task]");
  await click("[data-preflight]");
  await wait("[data-confirm-task]:disabled");
  assert.equal((await page.$$("[data-blocked=true]")).length,1);
  await wait(".cPanel [data-row-blocker]");
  await click("[data-inline-copy]");
  await page.type("dialog[open] [name=reason]","Verify new original");
  await click(submit);
  await wait("[data-copy-state=verified]");
  await click(".cRow .cPick");
  assert.equal((await page.$$("[data-row]")).length,2,"source picker covered the saved operation");
  assert.equal(await page.$eval(".cRow .cPick",button=>button.getAttribute("aria-pressed")),"true");
  await wait("[name=sections]:enabled");
  assert.equal(await page.$eval("[name=sections]",e=>e.value),"hosts");
  await click("[data-browse-receipts]");
  await page.waitForFunction(()=>[...document.querySelectorAll("[name=receipt] option")].some(o=>o.text.includes("inline.xml")));
  assert.equal(await page.$$eval("[name=receipt] option",opts=>opts.filter(o=>o.text.includes("inline.xml")).length),1);
  await page.select("[name=receipt]",receipt);
  await click("[data-save-task]");
  await click("[data-preflight]");
  await wait("[data-confirm-task]:enabled");
  assert.equal((await page.$$("[data-blocked=false]")).length,2);
  const size=page.viewport();
  for(const width of [1440,1366]){
    await page.setViewport({width,height:980});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"confirmation overflow");
    if(process.env.CAPTURE_ROLES==="1"){
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:".local/confirm-"+width+".png",fullPage:true});
    }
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
  if(process.env.CAPTURE_ROLES==="1"){
    await page.setViewport({width:1600,height:1050});
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:".local/workspace-real.png",fullPage:true});
  }
  const second=await page.$eval('[data-slot="1"] [data-open-reading]',a=>a.href);
  assert.equal(new URL(first).searchParams.get("receipt"),receipt);
  assert.notEqual(new URL(first).searchParams.get("reading"),new URL(second).searchParams.get("reading"));
  await click('[data-slot="1"] [data-open-reading]');
  await wait('[data-reading-state=partial]');
  await require("./followup.cjs")(page);
  await page.goto(home);
  await wait("[data-case-state=active]");
  console.log("D06.4/C06 browser: inline upload recovery, copy, blocked review, confirmation recovery and two linked readings OK");
};
