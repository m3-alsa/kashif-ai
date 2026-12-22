// Render the local viewer offline. The browser may only read the generated document.
const puppeteer = require("puppeteer")
const fs = require("node:fs")
const {pathToFileURL} = require("node:url")
const assert = require("node:assert/strict")
const [, , base, count] = process.argv
const url = pathToFileURL(base+".html").href

async function run() {
  const browser = await puppeteer.launch({
    userDataDir: base+"-profile",
    executablePath: process.env.ATLAS_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true, args: ["--disable-background-networking","--disable-sync","--no-first-run","--disable-extensions"]
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", err => errors.push(err.message))
    await page.setViewport({width:1440,height:960})
    await page.setRequestInterception(true)
    page.on("request", r => r.url() === url ? r.continue() : r.abort())
    await page.goto(url)
    // Fit using the installed Arabic typeface. Persist the measured sizes in the offline copy.
    const result = await page.evaluate(async () => {
      await document.fonts.ready
      const adjustments = []
      for (const node of document.querySelectorAll("svg text")) {
        const before = Number(node.getAttribute("font-size"))
        const max = Number(node.dataset.max)
        const width = node.getComputedTextLength()
        if (width <= max) continue
        const after = Math.floor(before*max/width*.99)
        if (after < 14) throw Error("Shorten label "+node.textContent)
        node.setAttribute("font-size", after)
        adjustments.push([node.closest("section").id,node.textContent,after])
      }
      return {adjustments,html:"<!doctype html>"+document.documentElement.outerHTML}
    })
    console.log("Font adjustments",result.adjustments)
    fs.writeFileSync(base+".html",result.html)
    await page.reload()
    const totals = await page.evaluate(() => [
      document.querySelectorAll("main section").length,
      document.querySelectorAll("nav a").length,
      [...document.querySelectorAll("nav a")].filter(a=>!document.querySelector(a.hash)).length,
      [...document.querySelectorAll("svg text")].filter(t=>t.getComputedTextLength()>Number(t.dataset.max)).length
    ])
    assert.deepEqual(totals,[Number(count), Number(count), 0, 0])
    for (const [term,hit,miss] of [["S10","p13","p07"],["S1","p07","p13"],["S24","p32","p03"],
           ["K04","p23","p50"],["k07","p40","p34"],["JOB_EVENT","p11","p15"],["","p01","none"]]) {
      const hits = await page.evaluate(term=>{
        const input=document.querySelector("input")
        input.value=term
        input.dispatchEvent(new Event("input"))
        return [...document.querySelectorAll("nav a:not([hidden])")].map(a=>a.hash.slice(1))
      },term)
      assert(hits.includes(hit) && !hits.includes(miss), term+" "+hits)
    }
    await page.click('a[href="#p47"]')
    await page.waitForSelector('a.current[href="#p47"]')
    await page.keyboard.press("ArrowLeft")
    await page.waitForSelector('a.current[href="#p48"]')
    await page.goBack()
    await page.waitForSelector('a.current[href="#p47"]')
    await page.goto(url)
    await page.emulateMediaType("print")
    await page.pdf({path:base+".pdf",preferCSSPageSize:true,printBackground:true,timeout:90000})
    assert.deepEqual(errors,[])
    console.log("Passed page, link, text width, search, arrow and back tests.")
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
