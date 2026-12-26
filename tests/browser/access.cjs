// Public boundary test. Authenticated steps run against a disposable fixture only.
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const {randomBytes} = require('node:crypto');
async function run() {
  const browser = await puppeteer.launch({headless:true, executablePath:process.env.CHROME_PATH,
    args:['--disable-background-networking','--no-first-run','--disable-sync']});
  try {
    const page = await browser.newPage();
    const base = process.env.WEB_ORIGIN || 'http://127.0.0.1:4174';
    const wait = selector=>page.waitForSelector(selector,{visible:true,timeout:6000});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    for (const width of [1440,1366]) {
      await page.setViewport({width,height:850});
      await page.goto(base+'/accounts',{waitUntil:'networkidle0'});
      assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for Accounts');
      assert.ok(!await page.$('table'), 'No account data before login');
      assert.ok(await page.evaluate(()=>innerWidth>=document.documentElement.scrollWidth));
    }
    await page.goto(base+'/workspace',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]')&&!await page.$('[data-window]'), 'Workspace requires sign-in');
    await page.goto(base+'/monitor',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for operation monitor');
    await page.goto(base+'/composer',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for task drafts');
    await page.goto(base+'/dictionary',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for dictionary');
    await page.goto(base+'/engagements',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for engagements');
    await page.goto(base+'/integrations/nmap',{waitUntil:'networkidle0'});
    assert.ok(await page.$('input[autocomplete="username"]'), 'Sign-in required for profiles');
    if (process.env.KASHIF_TEST_UI === '1') {
      await page.goto(base+'/accounts',{waitUntil:'networkidle0'});
      const secret = randomBytes(22).toString('base64url');
      async function submit() { await page.click('form:not(.toolbar) button[type=submit]'); }
      async function login(password) {
        await wait('input[name=login]');
        await page.type('input[name=login]', 'ui-owner');
        await page.type('input[name=password]', password);
        await submit();
      }
      const [initial,analyst,reviewer] = require('node:fs').readFileSync(0,'utf8').trim().split(/\r?\n/);
      await login(initial);
      await wait('input[name=current]');
      await page.type('input[name=current]',initial);
      await page.type('input[name=replacement]',secret);
      await page.type('input[name=confirm]',secret);
      await submit();
      await login(secret);
      await wait('[data-dashboard="manager"]');
      await wait('[data-filter="total"]');
      await page.click('.railHead a[href="/api-explorer"]');
      await wait("[data-api-search]");
      await page.type("[data-api-search]", "trainingResults");
      await page.click('[data-operation="trainingResults"]');
      await page.waitForFunction(()=>document.querySelector("[data-api-detail]")?.innerText.includes("Route registered"));
      await page.click('.railHead a[href="/training"]');
      await wait("[data-exercise=deduplicate]");
      await page.click("[data-exercise=deduplicate]");
      await wait("a[data-finding]");
      await page.click('[aria-label="Next findings page"]');
      await wait('[data-page="2"][aria-current="page"]');
      await page.click('[aria-label="Next findings page"]');
      await wait('[data-page="3"][aria-current="page"]');
      await page.click("a[data-finding]");
      await wait(".rgTrace");
      await page.goBack();
      await page.waitForFunction(()=>document.activeElement?.hasAttribute("data-finding"));
      console.log("D12.3: real schema and training, page 3 normalized fields and Back OK");
      await page.click('.railHead a[href="/accounts"]');
      await wait('[data-create]');
      await page.click('[data-create]');
      await wait('input[name=temporary_password]');
      await page.type('input[name=login]','ui-analyst');
      await page.type('input[name=display_name]','UI Analyst');
      await page.type('[name=phone]',"+1 202 555 0101");
      await page.type('[name=email]',"employee@example.test");
      await page.type('[name=digital_address]',"@analyst:example.test");
      await page.type('input[name=temporary_password]',randomBytes(21).toString('hex'));
      await submit();
      await page.waitForFunction(()=>document.body.innerText.includes('UI Analyst'),{timeout:5000});
      await page.setViewport({width:1440,height:900});
      await page.click('[aria-label="Edit ui-analyst"]');
      await wait('input[name=is_active]');
      assert.equal(await page.$eval('[name=email]',el=>el.value),"employee@example.test");
      assert.equal(await page.$eval('[name=phone]',el=>el.value),"+1 202 555 0101");
      assert.equal(await page.$eval('[name=digital_address]',el=>el.value),"@analyst:example.test");
      await page.click('input[name=is_active]');
      await page.type('[name=reason]','Review complete');
      await submit();
      const disabled=()=>page.waitForFunction(()=>
        document.querySelector('[aria-label="Edit ui-analyst"]')?.closest('tr').querySelector('.state')?.innerText==="Disabled",
        {timeout:5000});
      await disabled();
      await page.click('[aria-label="Activity for ui-analyst"]');
      await page.waitForFunction(()=>["createAccount","updateAccount"].every(action=>
        document.querySelector(".adminDesk tbody")?.innerText.includes(action)),{timeout:5000});
      await page.goBack();
      await disabled();
      // Fixture-only screenshot. No real account data, credentials or browser storage.
      if (process.env.CAPTURE_SAMPLE_UI==="1") {
        await page.screenshot({path:"docs/.10x/reviews/d03-accounts.png",fullPage:true});
      }
      await page.click("[data-bell]");
      await wait('[data-notice="broker_unavailable"]');
      await page.click('[data-notice="broker_unavailable"] button:last-of-type:not([data-read])');
      await wait("[data-ack]");
      await page.click('[data-feed="Latest"]');
      await wait('[data-notice="broker_unavailable"][data-unread=false]');
      await wait(".liveHot");
      await page.click(".liveHot");
      await wait("[data-ack]");
      if(process.env.CAPTURE_LIVE==="1")
        await page.screenshot({path:"docs/.10x/reviews/d05-2-incident.png"});
      await page.click("[data-ack]");
      await page.waitForFunction(()=>document.querySelector("[data-ack]")?.textContent.includes("Confirm cycle"));
      await page.click("[data-ack]");
      await page.waitForFunction(()=>document.querySelector(".liveInbox article")?.textContent.includes("Acknowledged"));
      assert.ok(await page.$eval(".liveInbox article",el=>el.textContent.includes("Waiting for recovery")));
      await page.keyboard.press("Escape");
      await page.waitForSelector("dialog[open]",{hidden:true});
      console.log("D05.2: reading left incident unacknowledged, explicit ack left it open OK");
      await require('./dictionary.cjs')(page);
      await require('./profiles.cjs')(page,analyst);
      await require('./engagements.cjs')(page,analyst,reviewer);
      await page.click('a[href="/audit"]');
      await wait('table tbody td');
      await page.click('[data-logout]');
      await wait('input[name=login]');
      await page.goBack();
      await wait('input[name=login]');
      assert.ok(!await page.$('table'));
      console.log('First password, sign-in, create, edit, audit, sign-out and Back OK');
    }
    assert.deepEqual(errors,[]);
    console.log('Private route blocked at 1440 and 1366');
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1});
