// I03. Synthetic UI only. No database, worker, customer files, credentials or external origin.
// node tests/browser/regression.cjs --list
// node tests/browser/regression.cjs --dist apps/web/dist --only reports,reports:document,delivery:pdf
// Requires built assets, local Puppeteer (NODE_PATH), Chrome (CHROME_PATH), Python and the project venv.
const fs=require("node:fs");
const path=require("node:path");
const {execFile}=require("node:child_process");
const {parseArgs}=require("node:util");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"../..");
const args=parseArgs({options:{
  list:{type:"boolean"},only:{type:"string"},dist:{type:"string",default:"apps/web/dist"},
  timeout:{type:"string",default:"180000"}
}}).values;
const entries=[];
function add(name,mode=""){
  const file=name==="live"?"live.mjs":name+".cjs";
  entries.push({id:name+(mode?":"+mode.toLowerCase():""),file,env:mode?{[mode+"_ONLY"]:"1"}:{}});
}
// Keep the allowlist explicit. access is public only, followup tests local link resolution.
for(const name of [
  "api-feedback","locale-coverage","followup","live","shell","access","language","role-home",
  "employees","assets","explorer","platform-settings","recovery","scope-targets","training",
  "reader-kit","reader-library","reader-columns","reader-proposals","mapped-results",
  "findings","table-rollout","table-live","risks","decisions","submissions","knowledge",
  "reports","report-review","delivery","verification"
])add(name);
add("role-home","LAPTOP");
for(const mode of ["PAGING","VIEWS","COLUMNS","EXPORT"])add("findings",mode);
for(const mode of ["DOCUMENT","BRAND","DYNAMIC"])add("reports",mode);
add("delivery","PDF");
const excluded={
  readiness:"Requires an actual database health response.",
  handoff:"Requires the disposable authenticated project and worker.",
  "access:authenticated":"Run the separate disposable browser probe for login, uploads and assignments.",
  "offline-trip":"Requires a freshly unpacked disposable demo and separate preparation."
};

// No project Vite config, environment files, proxy or existing WEB_ORIGIN. An uncovered
// request to an API always reaches an anonymous, read-only boundary with no backing data.
async function serve(dist){
  const vite=path.join(root,"apps/web/node_modules/vite/dist/node/index.js");
  const {preview}=await import(pathToFileURL(vite).href);
  if(!fs.existsSync(path.join(dist,"index.html")))throw Error("Build the web application first.");
  const server=await preview({
    configFile:false,envDir:false,root:path.join(root,"apps/web"),build:{outDir:dist},
    preview:{host:"127.0.0.1",port:0,open:false,headers:{
      "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
        "img-src 'self' data: blob:; frame-src blob:; connect-src 'self'; frame-ancestors 'none'; "+
        "base-uri 'none'; object-src 'none'; form-action 'self'"
    }},
    plugins:[{name:"isolated-ui",configurePreviewServer(instance){
      instance.middlewares.use((req,res,next)=>{
        if(!/^\/(api|health|ws)\//.test(req.url))return next();
        const health=req.url.startsWith("/health/");
        res.writeHead(health?503:403,{"Content-Type":"application/json","Cache-Control":"no-store"});
        res.end(JSON.stringify(health?{ready:false}:{code:"sign_in_required",message:"Signed out"}));
      });
    }}]
  });
  return {server,origin:"http://127.0.0.1:"+server.httpServer.address().port};
}

function run(entry,origin,timeout){
  const env={};
  // Never inherit capture switches, service credentials, login flags, or injected Node options.
  for(const key of ["PATH","PATHEXT","SystemRoot","SystemDrive","WINDIR","COMSPEC","TEMP","TMP",
    "TMPDIR","USERPROFILE","LOCALAPPDATA","APPDATA","HOME","LANG","LC_ALL","CHROME_PATH","NODE_PATH"])
    if(process.env[key])env[key]=process.env[key];
  env.NODE_PATH ||= path.join(root,".local/browser-check/node_modules");
  if(process.platform==="win32")env.CHROME_PATH ||= "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  const bin=path.join(root,process.platform==="win32"?".venv/Scripts":".venv/bin");
  env.PATH=bin+path.delimiter+(env.PATH||"");
  Object.assign(env,{WEB_ORIGIN:origin,PYTHONUTF8:"1",PYTHONDONTWRITEBYTECODE:"1"},entry.env);
  const start=performance.now();
  return new Promise(resolve=>execFile(process.execPath,[path.join(__dirname,entry.file)],
    {cwd:root,env,timeout,windowsHide:true,maxBuffer:2*1024*1024},(error,stdout,stderr)=>{
      resolve({...entry,passed:!error,duration_ms:Math.round(performance.now()-start),
        exit_code:error?error.code??null:0,timeout:!!error?.killed,
        stdout:stdout.trim().slice(-4000),stderr:stderr.trim().slice(-4000),
        error:error?.message.slice(-2000)});
    }));
}

async function main(){
  const ids=args.only?.split(",");
  if(ids?.some(id=>!entries.some(e=>e.id===id)))throw Error("Unknown fixture. Use --list.");
  const selected=ids?entries.filter(e=>ids.includes(e.id)):entries;
  if(args.list){console.log(JSON.stringify({selected,excluded},null,2));return;}
  const timeout=Number(args.timeout);
  if(!Number.isSafeInteger(timeout)||timeout<1000)throw Error("Use milliseconds for --timeout.");
  const dist=fs.realpathSync(path.resolve(root,args.dist));
  const dir=path.join(root,".local");
  if(dist!==path.join(root,"apps/web/dist")&&!dist.startsWith(dir+path.sep))
    throw Error("Use apps/web/dist or a dedicated build under .local.");
  fs.mkdirSync(dir,{recursive:true});
  const report=path.join(dir,"ui-regression-"+Date.now()+".json");
  const {server,origin}=await serve(dist);
  const summary={started:new Date().toISOString(),node:process.version,dist:path.relative(root,dist),
    origin,timeout_ms:timeout,excluded,selected:selected.map(e=>e.id),results:[],passed:0,failed:0};
  console.log(origin,report);
  const start=performance.now();
  try{
    for(const entry of selected){
      const result=await run(entry,origin,timeout);
      summary.results.push(result);
      summary[result.passed?"passed":"failed"]++;
      summary.duration_ms=Math.round(performance.now()-start);
      fs.writeFileSync(report,JSON.stringify(summary,null,2)+"\n");
      console.log(result.passed?"PASS":"FAIL",entry.id,result.duration_ms+" ms");
      if(!result.passed)console.error(result.stderr||result.error);
    }
  }finally{await server.close();}
  console.log(summary.passed+" passed, "+summary.failed+" failed in "+summary.duration_ms+" ms");
  if(summary.failed)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
