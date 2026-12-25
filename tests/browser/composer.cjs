// An assigned analyst in the disposable engagement fixture. No customer files.
const assert=require("node:assert/strict");

module.exports=async function composer(page){
  const wait=selector=>page.waitForSelector(selector,{visible:true,timeout:9000});
  const click=async selector=>{await wait(selector);await page.click(selector);};
  const rows=()=>page.$$eval("[data-row]",items=>items.map(el=>el.dataset.row));
  const value=selector=>page.$eval(selector,e=>e.value);
  const link=async()=>{
    await wait("[name=sample]:enabled");
    const sample=await page.$eval("[name=sample]",el=>el.querySelector("[data-sample]").value);
    await page.select("[name=sample]",sample);
  };
  await click("a[data-tasks]");
  await click("[data-new-task]");
  await wait("input[name=task-name]");
  await page.type("input[name=task-name]","Office evidence review");
  await page.select("[name=policy]","continue_independent");
  await page.select("[name=input-mode]","training");
  await click("[data-add=nmap]");
  await wait("[name=sections]:enabled");
  assert.equal(await page.$("[data-browse-receipts]"),null);
  await link();
  assert.ok(await page.$("[name=input-mode]:disabled"));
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
  assert.equal(await value("[name=input-mode]"),"training");
  assert.equal(await page.$("[data-preflight]"),null);
  assert.deepEqual(await rows(),order);
  await click('[data-row="'+ids[1]+'"] .cPick');
  assert.equal(await value("[name=sections]"),"hosts_services");
  await page.select("[name=policy]","stop_remaining");
  await click("[data-save-task]");
  await page.waitForFunction(()=>document.querySelector(".cActions")?.innerText.includes("v2"),{timeout:10000});
  assert.equal(await value("[name=sections]"),"hosts_services","lost active row on save");
  for(const width of [1440,1366]){
    await page.setViewport({width,height:920});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
    if(process.env.CAPTURE_COMPOSER==="1")await page.screenshot({
      path:"docs/.10x/reviews/d04-2-composer-"+width+".png",fullPage:true});
  }
  await page.setViewport({width:1440,height:900});
  console.log("D04.2 browser: clone, pin, override, keyboard, cycle, guard, save, reload and update OK");
};

// Run directly to compare request counts with identical API doubles and simulated 3 ms latency.
if(require.main===module) (async()=>{
  const fs=require("node:fs"),path=require("node:path"),ts=require("../../apps/web/node_modules/typescript");
  const src=fs.readFileSync(path.resolve(__dirname,"../../apps/web/src/features/composer/data.ts"),"utf8");
  const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const id="00000000-0000-4000-8000-000000000123",results=[];
  for(const size of [1,50]){
    const batches=Array.from({length:size},(_,n)=>({id:"batch-"+n}));
    const calls=[],api=async(path,options)=>{
      calls.push(path);
      await new Promise(done=>setTimeout(done,3));
      if(path.startsWith("readers"))return {items:[],next_cursor:null};
      assert.equal(options.period,id);
      if(path.includes("/batches?"))return {items:batches,next_cursor:null};
      if(path.includes("/receipts?"))return {items:[{id:path}],next_cursor:null};
      if(path.includes("/tasks?"))return {items:[],next_cursor:null};
      return {};
    };
    const mod={};
    new Function("exports","require",js)(mod,()=>({api}));
    const start=performance.now();
    await mod.load(id,id,"new");
    results.push({batches:size,requests:calls.length,collections:calls.filter(p=>/\/(batches|receipts)\?/.test(p)).length,
      ms:Math.round(performance.now()-start)});
  }
  console.table(results);
  assert.deepEqual(results.map(r=>r.collections),[0,0],"opening a blank draft enumerated evidence");
  assert.equal(results[0].requests,results[1].requests);
  assert.equal(results[0].requests,3,"A new task must not enumerate old task graphs");

  const mod={},calls=[],receipt={id:"one",batch_id:"batch"},task={id:"task",rows:[]};
  const page=(...items)=>({items,next_cursor:null});
  const api=async(path,options={})=>{
    calls.push(path);
    if(path.startsWith("readers?"))return page({id:"nmap",source:"nmap",active:true},{id:"nuclei",source:"nuclei",active:true});
    if(path.startsWith("readers/nmap/versions?"))return page({id:"new",state:"published"});
    if(path==="profiles/old")return {id:"old",profile_id:"nmap",state:"retired"};
    assert.equal(options.period,id);
    if(path.includes("/batches?"))return page({id:"batch"});
    if(path.includes("/tasks?"))return page(task);
    if(path==="tasks/task")return task;
    if(path==="receipts/one")return receipt;
    if(["engagements/"+id,"engagements/"+id+"/scope"].includes(path))return {};
    throw Error("Unexpected fetch "+path);
  };
  new Function("exports","require",js)(mod,()=>({api,compatible:()=>true}));
  const row=ref=>({source:"nmap",profile_version_id:"old",inputs:[{receipt_id:ref}]});
  task.rows=[row("one"),row("one")];
  const data=await mod.load(id,id,task.id);
  assert.equal(data.files.length,1);
  assert.equal(calls.filter(path=>path==="receipts/one").length,1);
  assert.equal(calls.filter(path=>path==="profiles/old").length,1);
  assert.deepEqual(data.pins.map(p=>[p.profile.id,p.available]),[["new",true],["old",false]]);
  const sample=row(mod.samples.nmap.id);
  assert.equal(mod.origin([...task.rows,sample]),"Mixed inputs");
  task.rows=[sample];calls.length=0;
  await mod.load(id,id,task.id);
  assert.equal(calls.some(path=>/batches|receipts/.test(path)),false);
  task.rows=[row("one")];receipt.batch_id="outside";
  await assert.rejects(mod.load(id,id,task.id),/Unscoped receipt/);
  console.log("C07 scoped pins, retired history, source-specific revisions and training separation OK");
})();
