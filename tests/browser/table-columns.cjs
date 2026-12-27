const assert=require("node:assert/strict");
module.exports=async function columns(page,start){
  const keys=()=>page.$$eval("th[data-col]",els=>els.map(el=>el.dataset.col));
  const original=["title","severity","asset_name","source","verdict","last_seen"];
  const field=k=>'[data-layout-column="'+k+'"]';
  const click=selector=>page.locator(selector).setTimeout(9000).click();
  for(const [width,lang] of [[1366,"en"],[390,"ar"]]){
    await page.setViewport({width,height:850});
    await page.goto(start);
    await page.waitForSelector("[data-finding]");
    await page.select(".appBar [data-language]",lang);
    await page.waitForSelector('html[lang="'+lang+'"]');
    assert.deepEqual(await keys(),original);
    assert.ok(await page.$("[data-column-toggle]"),"no interactive column editor");
    await click("[data-column-toggle]");
    await page.waitForSelector("[data-layout]");
    await page.select("[data-spacing]","compact");
    const pad=()=>page.$eval(".frList td",el=>parseFloat(getComputedStyle(el).paddingTop));
    const compact=await pad();
    await page.select("[data-spacing]","spacious");
    assert.ok(await pad()>compact);
    await click(field("asset_name")+" input[type=checkbox]");
    assert.ok(!(await keys()).includes("asset_name"));
    await page.focus(field("source")+" [data-move=up]");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    assert.deepEqual((await keys()).slice(0,2),["title","source"]);
    await page.focus(field("source")+" input[type=range]");
    await page.keyboard.press("End");
    assert.ok(await page.$eval('th[data-col=source]',el=>el.getBoundingClientRect().width>=320));
    await click(field("severity")+" [data-stick]");
    assert.equal((await keys())[0],"severity");
    assert.equal(await page.$eval("tbody td[data-col=severity]",el=>getComputedStyle(el).position),"sticky");
    assert.ok(await page.$eval("[data-layout]",el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await page.$eval("[data-layout]",el=>el.getBoundingClientRect().bottom<=el.closest(".frList").getBoundingClientRect().bottom));
    if(process.env.CAPTURE_TABLES)await page.screenshot({path:".local/columns-"+lang+".png"});
    await click("[data-layout-reset]");
    assert.deepEqual(await keys(),original);
    assert.equal(await page.$eval("[data-spacing]",el=>el.value),"normal");
    if(width>900){
      await page.evaluate(()=>{
        const dataTransfer=new DataTransfer();
        for(const [key,type] of [["source","dragstart"],["title","dragover"],["title","drop"]]){
          document.querySelector('[data-layout-column="'+key+'"]').dispatchEvent(
            new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
        }
      });
      assert.equal((await keys())[0],"source");
      await click("[data-layout-reset]");
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-layout]",{hidden:true});
    assert.ok(await page.$eval(".frList",el=>el.getBoundingClientRect().width<=innerWidth+1));
    assert.ok(await page.$eval(".frScroll",el=>el.clientHeight>=80));
    if(process.env.CAPTURE_TABLES)await page.screenshot({path:".local/table-"+lang+".png"});
    const size="[data-page-size]";
    await page.$eval(size,el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    assert.ok(await page.$eval(size,el=>{
      const r=el.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
    }),"page-size selector outside scroll region");
    await page.select(size,"10");
    await page.waitForFunction(()=>document.querySelectorAll("a[data-finding]").length===10);
    await click("[data-theme-toggle]");
    await click("[data-column-toggle]");
    await page.waitForSelector("[data-layout]");
    assert.ok(await page.$eval("[data-layout]",el=>{
      const style=getComputedStyle(el);
      return style.backgroundColor!==style.color&&!style.backgroundColor.startsWith("rgba");
    }));
    await page.keyboard.press("Escape");
    await click("[data-theme-toggle]");
  }
  console.log("T03: desktop/mobile, English/Arabic, drag, keyboard, width, visibility, sticky, density, reset OK");
};
