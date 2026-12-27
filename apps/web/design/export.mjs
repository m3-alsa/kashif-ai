import tailwindcss from "@tailwindcss/vite";
// Build only the synthetic entry. No application session, remote fonts or API calls.
import {build} from "vite";
import {mkdir,writeFile} from "node:fs/promises";
const result=await build({
  configFile:false, plugins:[tailwindcss()],
  build:{
    write:false, assetsInlineLimit:Infinity, modulePreload:false,
    rollupOptions:{input:"design.html"}
  }
});
const scripts=result.output.filter(f=>f.type==="chunk");
const styles=result.output.filter(f=>f.fileName.endsWith(".css"));
if(scripts.length!==1||styles.length!==1||result.output.some(f=>f.fileName.endsWith(".woff2")))
  throw new Error("Expected one self-contained script and stylesheet");
const script=scripts[0].code.replaceAll("</script","<\\/script");
if(!process.argv[2])await mkdir("dist",{recursive:true});
await writeFile(process.argv[2]??"dist/Kashif-Cyber-Slate.html",`<!doctype html>
<html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:">
<title>Kashif AI · Sample workspace</title>
<style>${styles[0].source}</style></head>
<body><div id="root"></div><script type="module">${script}</script></body></html>`);
