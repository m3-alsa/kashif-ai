// This journey only runs against the disposable manager fixture in browser_probe.py.
const assert = require("node:assert/strict");

module.exports = async function dictionary(page) {
  const wait = selector=>page.waitForSelector(selector,{visible:true,timeout:8000});
  const click = async selector=>{ await wait(selector); await page.click(selector); };
  const field = name=>"dialog[open] [name="+name+"]";
  const type = async (name,text)=>{await wait(field(name));await page.type(field(name),text);};
  async function commit() {
    await click("dialog[open] button[type=submit]");
    await page.waitForSelector("dialog[open]",{hidden:true,timeout:8000});
  }
  async function reason(button) {
    await click(button);
    await type("reason","Approved terminology");
    await commit();
  }
  async function add(label,definition,alias=false) {
    await click("[data-add-term]");
    await type("category","Network");
    await type("label",label);
    await type("normalized_key",label.toLowerCase());
    await type("definition",definition);
    if (alias) {
      const id = await page.$eval(field("alias_of_id"),s=>s.options[1].value);
      await page.select(field("alias_of_id"),id);
    }
    await commit();
    await wait('[aria-label="Edit '+label+'"]');
  }
  await click('a[href="/dictionary"]');
  await reason("[data-new-revision]");
  await add("Service","A network capability provided by an asset.");
  await add("Endpoint","نقطة تقديم الخدمة",true);
  await add("Gateway","A device connecting separate networks.");
  await click('[aria-label="Edit Gateway"]');
  await wait(field("definition"));
  await page.focus(field("definition"));
  await page.keyboard.press("End");
  await type("definition"," Recorded in the asset inventory.");
  await commit();
  await page.waitForFunction(()=>document.body.innerText.includes("asset inventory"));
  await reason("[data-publish]");
  await wait("[data-state=published]");
  assert.ok(!await page.$("[data-add-term]"));
  const published = page.url();
  await page.reload({waitUntil:"networkidle0"});
  await wait("[data-state=published]");
  assert.equal(page.url(),published);
  await reason("[data-new-revision]");
  await wait('[aria-label="Edit Endpoint"]');
  assert.ok(await page.$eval("main",m=>m.innerText.includes("نقطة تقديم الخدمة")));
  for(const width of [1440,1280,1366]) {
    await page.setViewport({width,height:920});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow "+width);
    if (process.env.CAPTURE_DICTIONARY==="1")
      await page.screenshot({path:"docs/.10x/reviews/d03-2-dictionary-"+width+".png",fullPage:true});
  }
  await page.type('input[aria-label="Search terms"]',"Gateway");
  await page.waitForFunction(()=>document.querySelectorAll("[data-term]").length===1);
  await page.setViewport({width:1440,height:900});
  // A second tab can publish while the first still has a dirty term.
  await click('[aria-label="Edit Gateway"]');
  await type("definition","Temporary wording");
  const other = await page.browser().newPage();
  try {
    await other.bringToFront();
    await other.goto(page.url(),{waitUntil:"networkidle0"});
    await other.waitForSelector("[data-publish]");
    await other.click("[data-publish]");
    await other.waitForSelector(field("reason"));
    await other.type(field("reason"),"Second publication");
    await other.click("dialog[open] button[type=submit]");
    await other.waitForSelector("[data-state=published]");
  } finally {
    await other.close();
    await page.bringToFront();
  }
  await wait(field("definition"));
  await click("dialog[open] button[type=submit]");
  await wait("dialog[open] [role=alert]");
  assert.ok(await page.$eval(field("definition"),el=>el.value.includes("Temporary wording")));
  await page.keyboard.press("Escape");
  await click("dialog .exitEdit .danger");
  await page.goBack();
  await wait("[data-state=retired]");
  assert.equal(page.url(),published);
  console.log("Dictionary create, alias, edit, publish, clone, search, history, layout and cross-tab conflict OK");
};
