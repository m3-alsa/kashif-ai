/** Laptop contract for the actual manager routes, with synthetic API responses only. */
const assert=require("node:assert/strict");
const puppeteer=require("puppeteer");
const ref=i=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const list=items=>({items,total:items.length,next_cursor:null});
async function run(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage(),errors=[],writes=[];
    await page.setViewport({width:1366,height:768});
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    const staff=["Lina Omar","Sami Ali","Nada Adil","Mazen Saleh","Sara Zaki","Hala Khaled","Yousef Adel","Noor Aziz"]
      .map((display_name,i)=>({id:ref(i),login:display_name.toLowerCase().replace(" ","."),display_name,
        role:i===0?"manager":i%3===2?"reviewer":"analyst",is_active:i!==3,version:1}));
    await page.setRequestInterception(true);
    page.on("request",r=>{
      const {pathname,searchParams}=new URL(r.url());
      if(!pathname.startsWith("/api/v1/"))return r.continue();
      const path=pathname.slice(8);
      const reply=data=>r.respond({status:200,contentType:"application/json",body:JSON.stringify(data)});
      if(path==="auth/session")return reply({user:staff[0],period_id:ref(22)});
      if(path==="auth/csrf")return reply({csrf_token:"synthetic"});
      if(r.method()!=="GET"){
        const data=JSON.parse(r.postData());
        writes.push([path,r.method(),r.headers()["x-expected-version"],data.is_active,data.reason]);
        if(writes.length===1)return r.respond({status:409,contentType:"application/json",
          body:JSON.stringify({code:"invalid_transition",message:"Invalid transition.",issues:[]})});
        if(path==="accounts/"+ref(1))Object.assign(staff[1],data);
        return reply(staff[1]);
      }
      if(path==="accounts"){
        const role=searchParams.get("role"),status=searchParams.get("status"),q=searchParams.get("q");
        const matches=staff.filter(s=>(!role||s.role===role)&&(!status||s.is_active===(status==="active"))&&(!q||s.login.includes(q)));
        const disabled=staff.filter(s=>!s.is_active).length;
        return reply({...list(matches),counts:{total:8,active:8-disabled,disabled,manager:1,analyst:5,reviewer:2}});
      }
      if(path==="audit"&&searchParams.get("account_id")===ref(1))return reply(list([{id:ref(20),actor_id:ref(0),
        actor_name:staff[0].display_name,action:"updateAccount",account_ref:ref(1),occurred_at:"2026-12-21T12:00:00Z",result:"allowed"}]));
      return reply(list([]));
    });
    await page.goto(process.env.WEB_ORIGIN+"/accounts");
    const click=s=>page.locator(s).click();
    const rows=n=>page.waitForFunction(n=>document.querySelectorAll(".adminDesk tbody tr").length===n,{},n);
    await rows(8);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    await page.screenshot({path:".local/employees.png"});
    await click("[data-create]");
    await page.waitForSelector("dialog[open] input[name=temporary_password]");
    assert.ok(await page.$("dialog[open] [name=phone]"),"Missing employee phone");
    await page.keyboard.press("Escape");
    await click(".adminStats .stat:nth-child(3)");
    await rows(5);
    await click('[aria-label="Edit sami.ali"]');
    await page.type('[name=phone]',"+1 202 555 0101");
    await page.type('[name=email]',"sami@example.test");
    await page.type('[name=digital_address]',"@sami:example.test");
    await page.select(".appBar [data-language]","ar");
    assert.match(await page.$eval("#edit-heading",e=>e.textContent),/تعديل/);
    assert.equal(await page.$eval("[name=phone]",e=>e.value),"+1 202 555 0101");
    assert.equal(await page.$eval("[name=digital_address]",e=>e.value),"@sami:example.test");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.select(".appBar [data-language]","en");
    await click('input[name=is_active]');
    await page.type('[name=reason]',"End of placement");
    await click('dialog[open] button[type=submit]');
    await page.waitForSelector("dialog[open] [role=alert]");
    const hint=()=>page.$eval("dialog[open] [role=alert]",e=>e.textContent);
    assert.match(await hint(),/current state/);
    await page.select(".appBar [data-language]","ar");
    assert.match(await hint(),/الحالة الحالية/);
    assert.doesNotMatch(await hint(),/مدير/);
    assert.equal(await page.$eval("[name=reason]",e=>e.value),"End of placement");
    assert.equal(staff[1].is_active,true);
    await page.select(".appBar [data-language]","en");
    await click('dialog[open] button[type=submit]');
    await page.waitForFunction(()=>document.querySelector('[aria-label="Edit sami.ali"]')?.closest("tr").innerText.includes("Disabled"));
    assert.deepEqual(writes,Array(2).fill(["accounts/"+ref(1),"PUT","1",false,"End of placement"]));
    assert.equal(staff[1].phone,"+1 202 555 0101");
    assert.equal(staff[1].email,"sami@example.test");
    assert.equal(staff[1].digital_address,"@sami:example.test");
    await click('[data-status=disabled]');
    await rows(2);
    await click('[aria-label="Activity for sami.ali"]');
    await page.waitForFunction(()=>document.querySelector(".adminDesk tbody")?.innerText.includes("updateAccount"));
    await page.goBack();
    await rows(2);
    assert.deepEqual(errors,[]);
    console.log("PASS employee directory, role, edit, disable, status, activity and Back");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
