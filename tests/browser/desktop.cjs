// Run only inside a fresh checkout with a disposable Compose project on 4180.
// No incoming password, credential file, customer record or reusable session is needed.
const {execFileSync} = require("node:child_process");
const {randomBytes} = require("node:crypto");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const project = process.env.KASHIF_QA_PROJECT || "";
assert.match(project, /^kashif-check(-[a-z0-9]+)?$/);
const compose = (...args) => execFileSync("docker", ["compose", "-p", project, ...args],
  {encoding:"utf8", timeout:300000, windowsHide:true, stdio:["ignore","pipe","pipe"]}).trim();
const address = "http://127.0.0.1:4180";
const welcome = () => compose("run","--rm","--no-deps","-T","setup","welcome");
const login = "24164341@su.edu.ye";

async function main(){
  assert.equal(compose("port","react","8080"),"127.0.0.1:4180");
  const temporary = welcome();
  assert(temporary.length===32,"Use a disposable first-boot project only");
  const changed = randomBytes(24).toString("hex");
  const browser = await puppeteer.launch({executablePath:process.env.CHROME_PATH, headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(address+"/login");
    async function signIn(password){
      await page.waitForSelector('input[name="login"]');
      await page.type('input[name="login"]',login);
      await page.type('input[name="password"]',password);
      await page.click('form.credentials button[type="submit"]');
    }
    await signIn(temporary);
    await page.waitForSelector('input[name="current"]');
    assert.equal(await page.evaluate(async()=> (await fetch("/api/v1/accounts")).status),403);
    for(const name of ["current","replacement","confirm"])
      await page.type('input[name="'+name+'"]',name==="current" ? temporary : changed);
    await page.click('form.credentials button[type="submit"]');
    await page.waitForSelector('input[name="login"]');
    console.log("First sign-in restricted and password changed");
    assert(welcome().length===0);
    compose("stop","react","worker","archives","django","db","broker","reader","lab");
    compose("up","--detach","--wait","--wait-timeout","240","--no-build");
    assert(welcome().length===0);
    await page.goto(address+"/login");
    await signIn(changed);
    await page.waitForFunction(async()=> {
      const response=await fetch("/api/v1/auth/session");
      return response.ok && (await response.json()).user.role==="manager";
    });
    console.log("Restart preserved the account and invalidated the temporary password");
    await page.evaluate(async()=>{
      const api=async(path,body,version)=>{
        const headers={};
        if(body){
          const session=await api("auth/session");
          headers["Content-Type"]="application/json";
          headers["X-CSRFToken"]=(await api("auth/csrf")).csrf_token;
          headers["X-Period-ID"]=session.period_id;
          headers["Idempotency-Key"]=crypto.randomUUID();
          if(version!=null) headers["X-Expected-Version"]=String(version);
        }
        const response=await fetch("/api/v1/"+path,{method:body?"POST":"GET",headers,
          body:body?JSON.stringify(body):undefined});
        if(!response.ok) throw Error(path+" "+response.status);
        return response.json();
      };
      const wait=async path=>{
        for(let i=0;i<120;i++){
          const row=await api(path);
          if(row.state==="verified") return;
          if(["failed","blocked"].includes(row.state)) throw Error(path+" "+row.state);
          await new Promise(resolve=>setTimeout(resolve,1000));
        }
        throw Error("Timeout "+path);
      };
      const locations=(await api("storage/locations")).items;
      if(!locations[0].available) throw Error("Missing archive worker");
      const task=await api("backups",{destination_ref:locations[0].id,reason:"Synthetic Desktop check"});
      await wait("backups/"+task.backup_id);
      const bundle=(await api("bundles")).items[0];
      const restore=await api("bundles/"+bundle.id+"/restores",{
        isolated_target_ref:locations[1].id,manifest_digest:bundle.manifest_digest,confirmed:true},bundle.version);
      await wait("restores/"+restore.restore_id);
    });
    console.log("Desktop encrypted backup and isolated restoration verified");
  } finally { await browser.close(); }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
