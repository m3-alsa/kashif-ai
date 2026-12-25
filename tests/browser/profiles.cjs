// D04.1 uses only the bundled contract and a synthetic preview.
const assert=require("node:assert/strict");
module.exports=async function profiles(page,analyst) {
  const wait=selector=>page.waitForSelector(selector,{visible:true,timeout:9000});
  const click=async selector=>{await wait(selector);await page.click(selector);};
  const capture=async name=>{
    for(const width of [1440,1366]){
      await page.setViewport({width,height:920});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow "+name+" "+width);
      if(process.env.CAPTURE_PROFILES==="1") await page.screenshot({
        path:"docs/.10x/reviews/d04-1-"+name+"-"+width+".png",fullPage:true});
    }
    await page.setViewport({width:1440,height:900});
  };
  async function publish(){
    await click("[data-transition=published]");
    await wait("dialog[open] textarea");
    await page.type("dialog[open] textarea","Approved contract");
    await click("dialog[open] button[type=submit]");
    await wait("[data-profile-state=published]");
    assert.ok(!await page.$("[data-edit-profile]"));
  }
  for(const source of ["nmap","nuclei"]){
    await click('a[href="/integrations"]');
    // The persistent navigation contains the same links before the library is mounted.
    await wait('[data-library] h1');
    assert.equal(await page.$eval("[data-library] h1",heading=>heading.textContent),"File readers");
    await click('[data-library] a[href="/integrations/'+source+'"]');
    await click("[data-register]");
    await click("dialog[open] button[type=submit]");
    await click("[data-new-profile]");
    await wait("[data-profile-editor]");
    await click("input[name=editable]");
    await page.goBack();
    await click("[data-keep]");
    await wait("[data-profile-editor]");
    await click("[data-save-profile]");
    await wait("[data-profile-state=draft]");
    await click("[data-edit-profile]");
    await wait("[data-profile-editor]");
    if (source==="nmap") await capture("xml");
    await click("input[name=editable]");
    await click("[data-save-profile]");
    await wait("[data-profile-state=draft]");
    await publish();
    const pinned=page.url();
    await click("[data-derive]");
    await wait("[data-profile-editor]");
    await page.select("select[name=setting]",source==="nmap"?"hosts":"partial_review");
    await click("[data-save-profile]");
    await wait("[data-profile-state=draft]");
    await wait(".rCompare .changed");
    if(source==="nuclei") await capture("jsonl");
    await publish();
    await page.goto(pinned,{waitUntil:"networkidle0"});
    await wait("[data-profile-state=retired]");
    assert.ok(!await page.$("[data-transition=published]"));
  }
  await click('a[href="/integrations"]');
  await wait("[data-library]");
  await capture("library");
  const ctx=await page.browser().createBrowserContext();
  try {
    const staff=await ctx.newPage();
    await staff.setViewport({width:1366,height:768});
    await staff.goto(new URL("/integrations/nuclei",page.url()).href,{waitUntil:"networkidle0"});
    await staff.type("[name=login]","case-analyst");
    await staff.type("[name=password]",analyst);
    await staff.click("button[type=submit]");
    await staff.waitForSelector("[data-profile-state=published]");
    assert.equal(await staff.$$eval("[data-revision]",rows=>rows.length),1);
    assert.ok(!await staff.$("[data-derive],[data-transition],[data-register]"));
  } finally {await ctx.close();await page.bringToFront();}
  console.log("D04.1 library, editor, guard, publish, derive, previous link and analyst view OK");
};
