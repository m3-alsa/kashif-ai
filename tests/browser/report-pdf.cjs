// Synthetic PDF generated locally and served entirely by the isolated delivery fixture.
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
module.exports=async function setup(page,edition,current){
  await page.setContent('<html lang="ar"><h1 dir="rtl">تقرير تجريبي</h1><p>Independent verification</p></html>');
  const bytes=Buffer.from(await page.pdf({format:"A4"}));
  const sha256=createHash("sha256").update(bytes).digest("hex");
  let mode="denied",gets=0,posts=0;
  function respond(r,url){
    assert.equal(r.headers()["x-period-id"],current());
    if(r.method()==="POST"){
      posts++;
      assert.ok(r.headers()["idempotency-key"]);
      assert.ok(r.headers()["x-csrftoken"]);
      assert.equal(r.headers()["x-expected-version"],undefined);
      assert.deepEqual(JSON.parse(r.postData()),{version_id:edition.id,sha256:edition.sha256});
      if(mode==="denied")return r.respond({status:403,contentType:"application/json",body:'{"code":"forbidden"}'});
      return r.respond({status:200,contentType:"application/json",body:JSON.stringify({
        sha256,word_sha256:mode==="stale"?"0".repeat(64):edition.sha256,bytes:bytes.length
      })});
    }
    gets++;
    assert.equal(url.searchParams.get("version_id"),edition.id);
    assert.equal(url.searchParams.get("sha256"),sha256);
    if(mode==="revoked")return r.respond({status:403,body:"denied"});
    const result=Buffer.from(bytes);
    if(mode==="corrupt")result[40]^=1;
    return r.respond({status:200,contentType:"application/pdf",body:result});
  }
  async function test({go,wait,click,role}){
    role("reviewer");
    await go();
    await wait("[data-download-report]");
    assert.ok(await page.$("[data-print-pdf]"),"issued edition needs PDF print preview");
    assert.equal(posts,0,"no automatic generation");
    for(mode of ["denied","stale","revoked","corrupt"]){
      await click("[data-print-pdf]");
      await wait("[data-pdf-error]");
      assert.equal(await page.$("[data-pdf-preview]"),null);
    }
    assert.equal(gets,2);
    mode="ok";
    await page.evaluate(()=>{
      const create=URL.createObjectURL;
      URL.createObjectURL=blob=>{
        const url=create(blob);
        window.pdfPreview={url,blob};
        return url;
      };
    });
    await click("[data-print-pdf]");
    await wait("[data-pdf-preview] iframe");
    assert.equal(await page.$eval("[data-pdf-preview] iframe",async el=>{
      if(el.src!==window.pdfPreview.url)return "";
      const raw=await window.pdfPreview.blob.arrayBuffer();
      const digest=await crypto.subtle.digest("SHA-256",raw);
      return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
    }),sha256);
    await page.setViewport({width:390,height:844});
    assert.ok(await page.$eval("[data-pdf-preview]",el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight));
    await page.evaluate(()=>window.dispatchEvent(new Event("live-revoked")));
    await page.waitForSelector("[data-pdf-preview]",{hidden:true});
    assert.equal(await page.$("[data-download-pdf]"),null);
    await page.setViewport({width:1280,height:720});
    role("analyst");await go();await wait("[data-report-status]");
    assert.equal(await page.$("[data-print-pdf]"),null);
    role("manager");await go();await wait("[data-download-pdf]");
    await page.select(".appBar [data-language]","ar");
    await page.evaluate(()=>{HTMLAnchorElement.prototype.click=function(){window.nameOfDownload=this.download;};});
    await click("[data-download-pdf]");
    await page.waitForFunction(()=>window.nameOfDownload==="KAI-2026-017-r1.pdf");
    await click("[data-print-pdf]");
    await wait("[data-pdf-preview] iframe");
    if(process.env.CAPTURE_FINDINGS){
      // Give Chromium's native PDF plugin a chance to paint before capturing the visual artifact.
      await new Promise(resolve=>setTimeout(resolve,1800));
      await page.screenshot({path:".local/print-preview-ar.png"});
    }
    await click("[data-close-pdf]");
    await page.waitForSelector("[data-pdf-preview]",{hidden:true});
    await page.select(".appBar [data-language]","en");
    mode="corrupt";
  }
  return {respond,test,sha256,allow:()=>mode="ok"};
};
