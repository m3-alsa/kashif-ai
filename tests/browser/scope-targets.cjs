// Synthetic API only. No scope writes reach the development server.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const origin = process.env.WEB_ORIGIN || "http://127.0.0.1:4174";
const id = "00000000-0000-4000-8000-000000000001";
const job = {id, client_id:id, period_id:id, version:1, reference:"D1", name:"Office", status:"draft"};
const grant = {id, purpose:"assessment", contract_ref:"A", revision:1, scope:["Office"],
  starts_at:"2025-01-01T00:00:00Z", ends_at:"2099-01-01T00:00:00Z"};
const list = (...items) => ({items,total:items.length,next_cursor:null});

async function run() {
  const browser = await puppeteer.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    let scope;
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith("/api/")) return request.continue();
      const path = url.pathname.slice("/api/v1/".length);
      if (path === "engagements/"+id+"/scopes") {
        scope = {...JSON.parse(request.postData()),id,revision:1};
        job.scope_id = id;
      }
      const data = {
        "auth/session":{user:{role:"manager",display_name:"Manager"},period_id:id},
        "auth/csrf":{csrf_token:"test"}, engagements:list(job), ["engagements/"+id]:job,
        clients:list({id,name:"Client",reference:"C1",active:true}),
        ["clients/"+id+"/authorizations"]:list(grant),
        ["engagements/"+id+"/scope"]:scope, ["engagements/"+id+"/scopes"]:scope,
      };
      return request.respond({status:200,contentType:"application/json",body:JSON.stringify(data[path]||list())});
    });
    await page.goto(origin+"/engagements?case="+id);
    const edit = '[data-case-action="addScope"]';
    const field = 'textarea[name="targets:Office"]';
    await page.waitForSelector(edit);
    await page.click(edit);
    await page.click(".caseEditor summary");
    const text = "192.0.2.1 80,443\n192.0.2.64/26 443";
    await page.type(field,text);
    await page.click('.caseEditor button[type="submit"]');
    await page.waitForFunction(()=>document.querySelector(".casePair")?.innerText.includes("192.0.2.64/26"));
    assert.deepEqual(scope.targets, [
      {limit:"Office",address:"192.0.2.1",ports:[80,443]},
      {limit:"Office",address:"192.0.2.64/26",ports:[443]},
    ]);
    await page.select(".appBar [data-language]","ar");
    await page.waitForSelector("html[lang=ar] "+edit);
    await page.click(edit);
    await page.waitForSelector(field,{visible:true});
    assert.equal(await page.$eval(field,node=>node.value),text);
    assert.match(await page.$eval(".caseEditor summary",node=>node.textContent),/المنافذ/);
    console.log("Manager scope entry and Arabic revision readback OK");
  } finally {
    await browser.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
