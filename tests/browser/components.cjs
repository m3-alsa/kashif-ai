// Exercise a real manager session and worker samples with the disposable catalog.
const assert = require("node:assert/strict");
module.exports = async function components(page) {
  const previous = page.url();
  const wait = selector=>page.waitForSelector(selector,{visible:true,timeout:15000});
  const click = async selector=>{await wait(selector);await page.click(selector);};
  async function capture(name){
    for(const width of [1440,1366]){
      await page.setViewport({width,height:920});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow "+name+" "+width);
      if(process.env.CAPTURE_COMPONENTS==="1")await page.screenshot({
        path:"docs/.10x/reviews/d06-2-"+name+"-"+width+".png",fullPage:true});
    }
    await page.setViewport({width:1440,height:900});
  }
  await click('a[href="/components"]');
  await wait('[data-source=nmap] [data-health=ready]');
  await wait('[data-source=nuclei] [data-health=ready]');
  await wait('[data-source=worker]');
  await capture("components");
  const search='[aria-label="Search components"]';
  await page.type(search,"nmap");
  await click("[data-source=nmap] a");
  await wait("[data-impact]");
  await page.goBack();
  await wait(search);
  assert.equal(await page.$eval(search,e=>e.value),"nmap");
  await page.goForward();
  await wait("[data-detail=nmap][data-active=true]");
  await wait("[data-impact]");
  await click("[data-enable]");
  await page.select("[name=sample_interval_seconds]","15");
  await page.select("[data-reason]","maintenance");
  await click("[data-review]");
  await wait("[data-review-policy]");
  await capture("policy");
  await click("[data-confirm-policy]");
  await wait("[data-active=false] [data-health=ready]");
  await page.reload({waitUntil:"domcontentloaded"});
  await wait("[data-detail=nmap][data-active=false]");
  assert.equal(await page.$eval("[name=sample_interval_seconds]",e=>e.value),"15");
  await click("[data-enable]");
  await page.select("[name=sample_interval_seconds]","30");
  await page.select("[data-reason]","return_to_service");
  await click("[data-review]");
  await click("[data-confirm-policy]");
  await wait("[data-detail=nmap][data-active=true]");
  await click('a[href="/components"]');
  await wait(search);
  await page.waitForFunction(()=>document.querySelector('[aria-label="Search components"]').value==="");
  await wait("[data-source=nuclei][data-enabled=true]");
  await click("[data-source=worker] a");
  await wait("[data-detail=worker] tbody tr");
  assert.ok(!await page.$("[data-enable]"));
  await page.goto(previous,{waitUntil:"domcontentloaded"});
  await wait("[data-case-state=active]");
  console.log("D06.2 browser: worker samples, impact, back/forward, policy review, persistence and responsive views OK");
};
