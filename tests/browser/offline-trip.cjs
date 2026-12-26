// D12.3. Only for the freshly unpacked, synthetic "d123roles" installation.
// No request interception or direct database writes. Each role has its own cookie jar.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const puppeteer = require("puppeteer");
const dir = path.resolve(".local/d123roles");
const origin = "http://127.0.0.1:8012";
const progress = path.join(dir, "trip.json");
const state = fs.existsSync(progress) ? JSON.parse(fs.readFileSync(progress)) : {};
const save = (patch) => {
  Object.assign(state, patch);
  fs.writeFileSync(progress, JSON.stringify(state, null, 2));
};
const credentials = path.join(dir,"access.json");
if (process.argv.includes("--prepare")) {
  // Only artificial local accounts. Never take a staff password from command-line flags.
  const password = () => crypto.randomBytes(24).toString("base64url");
  const keys = Object.fromEntries(["manager","analyst","reviewer"].map(role=>[role,[password(),password()]]));
  fs.writeFileSync(credentials, JSON.stringify(keys), {flag:"wx",mode:0o600});
  console.log("Prepared disposable account values. Do not share access.json.");
  process.exit(0);
}
const secret = JSON.parse(fs.readFileSync(credentials));
const sleep = ms => new Promise(done => setTimeout(done, ms));
const pages = {};
let focus;
async function request(actor, route, data, version, period = actor.period, expectedError) {
  const {status, body} = await actor.page.evaluate(async ({route, data, version, period}) => {
    const headers = {};
    if (period) headers["X-Period-ID"] = period;
    if (data) {
      const csrf = await (await fetch("/api/v1/auth/csrf")).json();
      headers["X-CSRFToken"] = csrf.csrf_token;
      headers["Content-Type"] = "application/json";
      if (!route.startsWith("auth/")) headers["Idempotency-Key"] = crypto.randomUUID();
      if (version !== undefined) headers["X-Expected-Version"] = String(version);
    }
    const response = await fetch("/api/v1/" + route, {method: data ? "POST" : "GET", headers,
      body: JSON.stringify(data)});
    return {status: response.status, body: await response.json().catch(() => ({}))};
  }, {route, data, version, period});
  if (expectedError) assert.equal(status, expectedError, route);
  else if (status >= 300) throw Error(route + " HTTP " + status + " " + body.code);
  return body;
}
async function login(browser, role) {
  const page = await (await browser.createBrowserContext()).newPage();
  const actor = {page};
  pages[role] = actor;
  focus = page;
  page.setDefaultTimeout(16000);
  page.on("pageerror", err => console.error(role, err.message));
  page.on("dialog", dialog => dialog.accept());
  await page.setViewport({width:1366, height:768});
  await page.goto(origin + "/login");
  assert.equal(await page.evaluate(() => location.origin), origin);
  // Reject a different local app before submitting even synthetic credentials.
  await page.evaluate(()=>fetch("/api/v1/auth/csrf").then(res=>res.json()));
  assert.ok((await page.browserContext().cookies()).some(c=>c.name==="kashif_demo_csrf"),"Expected the demo deployment");
  const authenticate = password => request(actor,"auth/login",{login:"demo-"+role,password});
  const flag = "initialized_"+role;
  if (!state[flag]) {
    if (role !== "manager") await request(pages.manager, "accounts", {
      login:"demo-"+role,display_name:"Demo "+role,role,temporary_password:secret[role][0]});
    const first = await authenticate(secret[role][0]);
    await request(actor, "auth/password", {current:secret[role][0], replacement:secret[role][1]},
      first.user.version,first.period_id);
    save({[flag]:true});
  }
  const session = await authenticate(secret[role][1]);
  assert.equal(session.user.role,role);
  actor.period = session.period_id;
  actor.id = session.user.id;
  return actor;
}
async function prepare(manager, analyst, reviewer) {
  const write = (...args) => request(manager, ...args);
  const reason = {reason:"Offline office rehearsal"};
  const ref = "DEMO-"+crypto.randomBytes(3).toString("hex");
  const terms = "dictionaries/"+(await write("dictionaries",reason)).id;
  await write(terms+"/entries",{label:"Service",normalized_key:"service",category:"Network",definition:"Office service"},1);
  await write(terms+"/publish",reason,2);
  const dictionary_version_id = terms.split("/")[1];
  const dates = {starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()};
  const client = "clients/"+(await write("clients",{name:"Cedar Trading · Demo",reference:ref})).id;
  const grant = await write(client+"/authorizations",{contract_ref:ref,grantor:"Training office",purpose:"assessment",
    ...dates,scope:["Office"]});
  const engagement = await write(client+"/engagements",{name:"Office evidence review",reference:ref,...dates,dictionary_version_id});
  const base = "engagements/"+engagement.id;
  const update = async (suffix, data) => write(base+suffix,data,(await write(base)).version);
  const scope = await update("/scopes",{authorization_id:grant.id,limits:["Office"],exclusions:[]});
  const assign = (actor,role) => update("/assignments",{role,account_id:actor.id,...reason});
  const active = await assign(analyst,"analyst"), review = await assign(reviewer,"reviewer");
  await update("/activate",{analyst_assignment_id:active.id, reviewer_assignment_id:review.id,
    scope_id:scope.id,dictionary_version_id});
  for (const source of ["nmap","nuclei"]) {
    const profile = JSON.parse(fs.readFileSync(path.join(dir,"demo/Reader-kit/profiles",source+".json")));
    const reader = await write("readers",{name:source,code:source,source});
    const revision = await write("readers/"+reader.id+"/versions",profile,reader.version);
    await write("profiles/"+revision.id+"/transition",{state:"published",...reason},revision.version);
  }
  save({client:client.split('/')[1],id:engagement.id,analyst:active.id,reviewer:review.id,ref});
}
async function visit(actor, route, ready) {
  focus = actor.page;
  await focus.goto(origin+route);
  await wait(ready);
}
const wait = selector => focus.waitForSelector(selector,{visible:true});
const click = async selector => (await wait(selector+":enabled")).click();
async function capture(name) {
  const page = focus;
  await page.screenshot({path:path.join(dir,name+".png")});
  const overflow = await page.evaluate(() => [document.documentElement.scrollWidth-innerWidth,
    document.documentElement.scrollHeight-innerHeight]);
  console.log(name, "page overflow",overflow);
  assert.ok(overflow.every(pixels=>pixels<=1),name+" exceeds the laptop viewport");
}
async function journey(browser) {
  const m = await login(browser,"manager"), a = await login(browser,"analyst"), r = await login(browser,"reviewer");
  if (!state.id) await prepare(m,a,r);
  a.period=state.analyst; r.period=state.reviewer;
  const base="engagements/"+state.id, query=actor=>"?case="+state.id+"&period="+actor.period;
  await request(a,"accounts",undefined,undefined,undefined,403);
  await visit(m,"/engagements"+query(m)+"&client="+state.client,"[data-case-state=active]");
  await capture("01-manager");
  await click("[data-show-grants]");
  await focus.waitForFunction(()=>document.activeElement?.hasAttribute("data-grants"));
  if (!state.task) {
    await visit(a,"/composer"+query(a)+"&task=new","[data-composer]");
    await focus.type("[name=task-name]","Office · two evidence files");
    await click("[data-add=nmap]"); await click("[data-add=nuclei]");
    await click("[data-test-files]"); await click("[data-accept-files]");
    await click("[data-prepare-all]");
    await wait("[data-copy-state=verified]");
    await capture("02-composer");
    const response = focus.waitForResponse(res => res.url().endsWith(base+"/tasks") && res.request().method()==="POST");
    await click("[data-save-task]");
    const task = await (await response).json();
    assert.equal(task.rows.length,2);
    save({task:task.id});
  }
  const pathTask="tasks/"+state.task;
  if(state.confirmed) {
    await visit(a,"/monitor"+query(a)+"&task="+state.task,"[data-monitor] .mAttempt");
    await capture("03-operations");
  }
  if (!state.confirmed) {
    await visit(a,"/composer"+query(a)+"&task="+state.task,"[data-preflight]");
    await click("[data-preflight]");
    const plan=await request(a,pathTask+"/preflight");
    assert.equal(plan.pins.length,2);
    await click("[data-confirm-task]");
    await focus.waitForFunction(()=>location.pathname==="/monitor"||location.pathname==="/workspace");
    save({confirmed:true,pins:plan.pins});
    await wait("[data-monitor] [data-position]");
    await capture("03-operations");
  }
  for(let i=0;i<100;i++){
    const task=await request(a,pathTask+"/monitor");
    if(task.state==="completed") break;
    assert.ok(!["failed","waiting","partial"].includes(task.state)&&i<99,"task "+task.state);
    await sleep(600);
  }
  for (const pin of state.pins) {
    const op=await request(r,"operations/"+pin.operation_id);
    assert.deepEqual(op.receipt_ids,pin.receipt_ids);
    assert.ok(op.reading_id);
    if (state[op.reading_id]) continue;
    const path="readings/"+op.reading_id;
    const compare=await request(a,path+"/comparison");
    await request(a,path+"/apply",{comparison_id:compare.comparison_id,accept_partial:false},compare.context_version);
    const items=await request(a,base+"/findings?reading_id="+op.reading_id);
    save({[op.reading_id]:true,...(items.total?{reading:op.reading_id}:{})});
  }
  assert.ok(state.reading);
  console.log("Verified two completed operations and receipt links");
  await review(a,r,base,query);
  if(!state.replacement && process.argv.includes("--correct")) await correct(r,base,query);
}
async function main(){
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {await journey(browser);}
  catch (error) {
    if(focus) {
      await focus.screenshot({path:path.join(dir,"last.png")}).catch(()=>{});
      console.error(await focus.evaluate(()=>[location.pathname,document.body.innerText.slice(-360)]).catch(()=>""));
    }
    throw error;
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});

async function review(a,r,base,query) {
  if(!state.confirmation) {
    const items=await request(a,base+"/findings?reading_id="+state.reading);
    const policy=items.items.find(f=>f.title==="Account policy");
    assert.ok(policy);
    const route="findings/"+policy.id, suffix="?engagement_id="+state.id;
    const row=await request(a,route+suffix);
    const history=await request(a,route+"/occurrences"+suffix);
    const body={verdict:"confirmed",reason:"The supplied office record identifies the account policy.",
      occurrence_id:history.items[0].id};
    await request(r,route+"/decisions",body,row.version,r.period,403);
    await request(a,route+"/decisions",body,row.version);
    save({confirmation:policy.id});
  }
  async function send(){
    await click("[data-save-draft]");
    await click("[data-preview-draft]");
    await click("[data-submit-draft]");
    await wait("[data-frozen]");
  }
  if(state.digest) {
    await visit(r,"/reports"+query(r),"[data-download-report]");
    const response=focus.waitForResponse(res=>res.url().includes("/file?"));
    await click("[data-download-report]");
    assert.equal(crypto.createHash("sha256").update(await (await response).buffer()).digest("hex"),
      state.replacement??state.digest);
    console.log("PASS Reopened the current edition with no byte changes");
    return;
  }
  if(!state.sent) {
    await visit(a,"/submissions"+query(a),"[data-summary]");
    await focus.type("[data-summary]","The supplied office records identify an account policy requiring owner review.");
    await focus.type("textarea:not([data-summary])","Only the submitted office records were reviewed.");
    await focus.type('[aria-label="Filter findings"]',"Account policy");
    const choice=await wait("[data-include]");
    assert.equal(await focus.$$eval("[data-include]", all=>all.length),1);
    if(!await choice.evaluate(el=>el.checked)) await choice.click();
    await send();
    save({sent:true});
  }
  if(!state.returned){
    await visit(r,"/submissions"+query(r),"[data-return]");
    await click("[data-return]");
    await focus.type("[data-reason]","Clarify the limits of the evidence.");
    await focus.type("[data-item-note]","State whether current policy enforcement was verified.");
    await click("[data-decide]");
    await wait("[data-feedback]");
    save({returned:true});
    await capture("04-review");
  }
  if(!state.corrected) {
    await visit(a,"/submissions"+query(a),"[data-feedback]");
    await focus.type("[data-summary]"," Current policy enforcement was outside the scope of this review.");
    await send();
    save({corrected:true});
  }
  if(!state.accepted){
    await visit(r,"/submissions"+query(r),"[data-accept]");
    await click("[data-accept]");
    await click("[data-decide]");
    await wait("[data-report-reference]");
    save({accepted:true});
  }
  const reports=await request(r,base+"/reports");
  assert.equal(reports.total,1);
  const report="reports/"+reports.items[0].id;
  const submissions=await request(r,base+"/submissions");
  assert.equal(submissions.total,2);
  assert.notEqual(submissions.items[0].snapshot_id,submissions.items[1].snapshot_id);
  await request(a,report+"/editor",undefined,undefined,undefined,403);
  console.log("Returned, corrected, accepted. Analyst denied editorial access.");
  if(!reports.items[0].current_id) {
    await visit(r,"/reports"+query(r),"[data-report-text]");
    await focus.type("[data-report-text]","The office account policy is documented in the submitted record. This demonstration uses synthetic evidence only.");
    await focus.type("[data-action]","Confirm who owns the policy, document the approval date, and retain a signed review record.");
    await click("[data-save-report]");
    await click("[data-preview-report]");
    await wait("[data-issue-report]");
    await capture("05-report");
    await click("[data-issue-report]");
    await focus.waitForSelector("[data-download-report]",{timeout:45000});
  } else await visit(r,"/reports"+query(r),"[data-download-report]");
  const editions=await request(r,report+"/versions");
  assert.equal(editions.total,1);
  const edition=editions.items[0];
  const download=focus.waitForResponse(res=>res.url().includes(report+"/file?"));
  await click("[data-download-report]");
  const response=await download;
  assert.equal(response.status(),200);
  const bytes=await response.buffer();
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"),edition.sha256);
  fs.writeFileSync(path.join(dir,"Cedar-Office.docx"),bytes);
  await capture("06-issued");
  save({digest:edition.sha256});
  console.log("PASS Word",bytes.length,"bytes, matching SHA-256");
}

async function correct(reviewer,base,query) {
  const manager=pages.manager;
  const row=(await request(manager,base+"/reports")).items[0];
  const report="reports/"+row.id;
  const versions=async()=> (await request(reviewer,report+"/versions")).items;
  const first=(await versions()).find(e=>e.sha256===state.digest);
  assert.ok(first);
  if(!row.correction_id && !first.replaced_at) {
    await visit(manager,"/reports"+query(manager),"[data-corrections] textarea");
    await focus.type("[data-corrections] textarea","Distinguish same-name records in the inventory and clarify assessment limits.");
    await click("[data-corrections] .rvActions button");
    await wait("[data-corrections] .rvConfirm");
  }
  if(!first.replaced_at) {
    await visit(reviewer,"/reports"+query(reviewer),"[data-corrections] .rvConfirm a");
    const resp=focus.waitForResponse(res=>res.url().includes(report+"/file?"));
    await click("[data-download-report]");
    assert.equal(crypto.createHash("sha256").update(await (await resp).buffer()).digest("hex"),state.digest);
    await focus.click("[data-corrections] .rvConfirm a");
    const text=await wait("[data-report-text]");
    await text.focus(); await focus.keyboard.press("End");
    await focus.keyboard.type(" Identical host labels denote separate submitted records, not a verified count of distinct devices.");
    await click("[data-save-report]");
    await click("[data-preview-report]");
    await wait("[data-issue-report]");
    await capture("07-correction");
    await click("[data-issue-report]");
    await focus.waitForSelector("[data-download-report]",{timeout:45000});
  } else await visit(reviewer,"/reports"+query(reviewer),"[data-download-report]");
  const list=await versions();
  const current=list.find(e=>!e.replaced_at);
  assert.equal(list.length,2);
  assert.ok(current && current.revision===2 && current.sha256!==state.digest);
  await request(reviewer,report+"/file?version_id="+first.id,undefined,undefined,undefined,404);
  const resp=focus.waitForResponse(res=>res.url().includes(report+"/file?"));
  await click("[data-download-report]");
  const bytes=await (await resp).buffer();
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"),current.sha256);
  fs.writeFileSync(path.join(dir,"Cedar-Office-r2.docx"),bytes);
  await capture("08-final");
  save({replacement:current.sha256});
  console.log("PASS correction, original download retired, new edition verified",bytes.length);
}
