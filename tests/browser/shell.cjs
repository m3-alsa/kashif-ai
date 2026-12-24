// D02.1 / S27. Exercise public links and focus using a real browser history stack.
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');

const base = process.env.WEB_ORIGIN || 'http://127.0.0.1:5174';
const list = '/sample/engagements/142/findings';

async function journey(page, width) {
  await page.setViewport({width, height: 900});
  await page.goto(base + list + '?page=3', {waitUntil:'networkidle0'});
  const visible = selector => page.waitForSelector(selector, {visible:true, timeout:4000});
  const first = 'main a[href*="/findings/F-"]';
  const target = await page.evaluate(selector => document.querySelector(selector)?.href, first);
  assert.ok(target, 'Page 3 must expose a real finding link');
  await page.click(first);
  const evidence = 'main a[href*="/evidence/EV-"]';
  await visible(evidence);
  const source = await page.$eval(evidence, a => a.href);
  await page.click(evidence);
  await visible('main [data-evidence]');
  assert.equal(page.url(), source);
  await page.click('[aria-label="Switch theme"]');
  await page.goBack();
  await visible(evidence);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'open-record');
  assert.equal(page.url(), target);
  if (width>930) {
    const response = page.waitForResponse(r=>r.url().endsWith('/health/ready/'));
    await page.click('button[aria-label="Refresh API status"]');
    await response;
  }
  await page.goBack();
  await visible(first);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(page.url(), base + list + '?page=3');
  assert.equal(await page.evaluate(() => document.activeElement.href), target);
  await page.goForward();
  await visible(evidence);
  await page.goForward();
  await visible('main [data-evidence]');
  assert.equal(page.url(), source);
  const input = 'textarea[aria-label="Analyst note"]';
  assert.ok(await page.$(input), 'The evidence view must support a sample note');
  await page.type(input, 'A11 سجل داخلي');
  await page.goBack();
  await visible('dialog[open]');
  await page.waitForFunction(url => location.href === url, {}, source);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', {hidden:true});
  assert.equal(await page.$eval(input, el => el.value), 'A11 سجل داخلي');
  assert.equal(page.url(), source);
  assert.equal(await page.evaluate(()=>document.activeElement.tagName),'TEXTAREA');
  assert.ok(!page.url().includes('A11'));
  await page.goBack();
  await visible('dialog[open]');
  await page.waitForFunction(url => location.href === url, {}, source);
  await page.click('dialog [data-save]');
  await visible(evidence);
  await page.goForward();
  await visible(input);
  assert.equal(await page.$eval(input, el => el.value), 'A11 سجل داخلي');
  console.log('History and guard OK', width);
}

async function verifyList(page, browser) {
  const first = '.finding';
  const visible = selector => page.waitForSelector(selector,{visible:true,timeout:3500});
  const click = label => page.click('button[aria-label="'+label+'"]');
  await page.setViewport({width:390, height:680});
  await page.goto(base+list, {waitUntil:'networkidle0'});
  await click("Filters");
  await page.select('select[aria-label=Status]', 'Open');
  await page.keyboard.press('Escape');
  await page.click('th:first-child button');
  await click("Columns");
  await page.click('.toolbar input[type=checkbox]');
  await page.keyboard.press('Escape');
  await click("Page 3");
  await visible('[aria-label="Page 3"][aria-current]');
  const before = page.url();
  assert.match(before, /status=Open/);
  assert.match(before, /sort=Finding/);
  const original = await page.evaluate(()=>{
    document.querySelector('.scroll').scrollLeft=10;
    scrollTo(0,110);
    return {y:scrollY,x:document.querySelector('.scroll').scrollLeft,href:document.querySelector('.finding').href};
  });
  assert.ok(original.y && original.x);
  await page.focus(first);
  await page.keyboard.press('Enter');
  await visible('#open-record');
  await click('Switch theme');
  await page.goBack();
  await visible(first);
  assert.equal(page.url(),before);
  assert.equal(await page.$$eval('th',els=>els.length),6,'Columns retained after leaving the list');
  assert.deepEqual(await page.evaluate(()=>({y:scrollY,x:document.querySelector('.scroll').scrollLeft,href:document.activeElement.href})),original);
  await click('Open navigation');
  await visible('.mobileMenu[open]');
  await page.click('.mobileMenu a[aria-label=Assets]');
  await visible('#asset-0');
  await page.click('#asset-0');
  await visible(first);
  assert.deepEqual(await page.$$eval('td:nth-child(2) bdi',els=>[...new Set(els.map(e=>e.innerText))]),['gateway.cedar.example']);
  await page.goto(base+list+'?sort=constructor&page=bad');
  await visible(first);
  await page.keyboard.press('/');
  await page.keyboard.type('F-022');
  await page.waitForFunction(()=>document.querySelectorAll('.finding').length===1);
  assert.ok(!page.url().includes('F-022'));
  await page.click(first);
  await visible('#open-record');
  await page.click('#open-record');
  await visible('textarea');
  const deep = page.url();
  assert.equal(await page.$eval('[data-evidence] bdi[dir=auto]',e=>getComputedStyle(e).direction),'rtl');
  assert.equal(await page.$eval('html',e=>e.dir),'ltr');
  const newTab = browser.waitForTarget(t=>t.url()===deep && t!==page.target(),{timeout:5000});
  await page.click('a[target=_blank]');
  const tab = await (await newTab).page();
  await tab.waitForSelector('[data-evidence]');
  await tab.reload();
  await tab.waitForSelector('[data-evidence]');
  assert.equal(tab.url(),deep);
  assert.equal(await tab.evaluate(()=>window.opener),null);
  await tab.close();
  await page.bringToFront();
  await page.type('textarea','Unsaved');
  await page.click('a.back');
  await visible('dialog[open]');
  await page.click('dialog .danger');
  await visible('#open-record');
  await page.click('#open-record');
  await visible('textarea');
  assert.equal(await page.$eval('textarea',e=>e.value),'');
  await page.type('textarea','Keep');
  for (const action of ['reload','close']) {
    const prompt = new Promise(resolve=>page.once('dialog',async dialog=>{
      assert.equal(dialog.type(),'beforeunload');
      await dialog.dismiss();
      resolve();
    }));
    if (action==='reload') void page.reload({timeout:2000}).catch(()=>{});
    else await page.close({runBeforeUnload:true});
    await prompt;
    assert.equal(await page.$eval('textarea',e=>e.value),'Keep');
  }
  await page.click('.notes .actions .primary');
  await page.waitForSelector('.notes .actions .primary:disabled');
  console.log('Filtered history, scroll, columns, keyboard, direct tab, discard and native guards OK');
}

async function appearance(page) {
  await page.goto(base+list+'?page=3',{waitUntil:'networkidle0'});
  await page.setViewport({width:1440,height:850});
  await page.click('[aria-label="Analyst preferences"]');
  await page.click('.popBody label:last-of-type input');
  await page.keyboard.press('Escape');
  await page.click('[aria-label="Toggle sidebar"]');
  await page.reload({waitUntil:'networkidle0'});
  assert.ok(await page.$('.compact.collapsed'));
  assert.ok(await page.$eval('.brand img',img=>img.naturalWidth>0 && img.src.endsWith('mark.png')));
  await page.click('[aria-label="Toggle sidebar"]');
  await page.click('.mark');
  assert.equal(await page.$eval('.mark',el=>el.getAttribute('aria-pressed')),'true');
  for(const width of [1440,1024,390]) {
    await page.setViewport({width,height:780});
    await page.evaluate(()=>document.documentElement.style.fontSize="200%");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Text zoom at '+width);
    await page.evaluate(()=>document.documentElement.style.fontSize="");
  }
  console.log('Persistent appearance, local bookmark, 200% root type size OK');
}

async function main(){
  const browser = await puppeteer.launch({headless:true, executablePath:process.env.CHROME_PATH,
    args:['--disable-background-networking','--no-first-run','--disable-sync']});
  const timeout = setTimeout(()=>{ console.error('Browser suite timed out'); process.exitCode=1; void browser.close(); },90000);
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => {if (m.type()==='error') console.error(m.text().slice(0,220));});
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base+'/engagements/142/findings?page=3',{waitUntil:'networkidle0'});
    assert.equal(page.url(),base+list+'?page=3','Old sample links must enter the training area');
    assert.ok(await page.$('[data-leave-sample]'));
    for (const width of [1440, 1024, 390]) await journey(page, width);
    await page.goto(base + '/sample', {waitUntil:'networkidle0'});
    assert.ok(await page.$('nav a[aria-current="page"]'), 'Active workspace link');
    await verifyList(page,browser);
    await appearance(page);
    assert.deepEqual(errors, []);
  } finally { clearTimeout(timeout); await browser.close(); }
}
main().catch(e => {console.error(e); process.exitCode=1;});
