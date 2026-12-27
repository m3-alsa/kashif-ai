import {useText} from "../../locale";
import {Download} from "lucide-react";
import inventory from "../../../../../tests/fixtures/d07-1-inventory.xml?raw";
import findings from "../../../../../tests/fixtures/d08-1-e07.jsonl?raw";
import {packages,sources,type Source,type Profile,type ProfileInput,compatible,columnKeys,isMapped} from "./library";
import "./kit.css";
import workbook from "../../../../../packages/reader-example.xlsx?url";

const example={host:"192.0.2.10",id:"EX-1",title:"Review configuration",risk:"medium"};
export const samples={csv:"address,status\n192.0.2.10,up\n192.0.2.11,down\n",nmap:inventory,nuclei:findings,
  mapped_csv:"host,id,title,risk\n"+Object.values(example).join(",")+"\n",
  mapped_txt:"host|id|title|risk\n"+Object.values(example).join("|")+"\n",
  mapped_installed:"REVIEW host=host.test|id=F01|title=Review|risk=high\n",
  mapped_html:"<table><tr><th>host</th><th>id</th><th>title</th><th>risk</th></tr><tr><td>"+Object.values(example).join("</td><td>")+"</td></tr></table>",
  mapped_xlsx:workbook,
  mapped_xml:"<report><item><host>192.0.2.10</host><id>EX-1</id><title>Review configuration</title><risk>medium</risk></item></report>",
  mapped_yaml:"- host: 192.0.2.10\n  id: EX-1\n  title: Review configuration\n  risk: medium\n",
  mapped_json:JSON.stringify([example]),mapped_jsonl:JSON.stringify(example)+"\n"};
export function starter(source:Source):ProfileInput{
  const pkg=packages[source];
  return {...pkg,defaults:pkg.defaults.map(pair=>({...pair,value:pair.key==="missing_fields"?"reject":
    pair.key==="invalid_lines"?"partial_review":pair.value}))};
}

// JSON.parse checks syntax, but silently replaces duplicate keys. Inspect the original
// tokens too, including escaped names. The profile grammar never needs deep nesting.
function uniqueSettings(raw:string){
  const parsed=JSON.parse(raw);
  const stack:Set<string>[]=[];
  for(const match of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]/g)){
    const token=match[0];
    if(token==="{"||token==="["){
      if(stack.length>=12)throw Error("Too deep");
      stack.push(new Set());
    }else if(token==="}"||token==="]")stack.pop();
    else if(token.endsWith(":")){
      const key=JSON.parse(token.slice(0,-1)),keys=stack.at(-1)!;
      if(keys.has(key))throw Error("Duplicate key");
      keys.add(key);
    }
  }
  return parsed;
}

// Only import the local schema. Never pass a supplied reader implementation or extra fields to the API.
export function readSettings(source:Source,raw:string):ProfileInput{
  const pkg=packages[source], file=uniqueSettings(raw);
  const reject=():never=>{throw Error("Invalid profile");};
  if(!file||!Array.isArray(file.defaults)||!Array.isArray(file.allowed_changes))return reject();
  const limit=file.input_spec?.max_bytes;
  const defaults:ProfileInput["defaults"]=isMapped(source)?file.defaults.map((item:{key:string;value:string})=>{
    if(!item||typeof item.key!=="string"||typeof item.value!=="string")return reject();
    return {key:item.key,value:item.value};
  }):pkg.defaults.map(({key})=>{
    const value=file.defaults.find((pair:{key:string})=>pair?.key===key)?.value;
    if(typeof value!=="string")return reject();
    return {key,value};
  });
  if(source==="csv")for(const key of columnKeys){
    const pair=file.defaults.find((entry:{key:string})=>entry?.key===key);
    if(pair)defaults.push({key,value:pair.value});
  }
  const allowed_changes=pkg.allowed_changes.filter(k=>file.allowed_changes.includes(k));
  const draft={...pkg,defaults,allowed_changes,input_spec:{...pkg.input_spec,max_bytes:limit}};
  function canonical(value:unknown):string{
    if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
    if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(
      k=>JSON.stringify(k)+":"+canonical((value as Record<string,unknown>)[k])).join(",")+"}";
    return JSON.stringify(value);
  }
  if(!compatible(source,draft)||canonical(draft)!==canonical(file))return reject();
  return draft;
}

/** Export only the public input schema. Database IDs, authors and decision reasons stay local. */
export function exportSettings(source:Source,row:Profile):string|undefined{
  const pkg=packages[source];
  if(!compatible(source,row))return;
  const keys=[...pkg.defaults.map(p=>p.key),...columnKeys] as string[];
  const defaults=isMapped(source)?row.defaults:[...row.defaults].sort((a,b)=>keys.indexOf(a.key)-keys.indexOf(b.key));
  const data={...pkg,defaults,input_spec:row.input_spec,
    allowed_changes:pkg.allowed_changes.filter(k=>row.allowed_changes.includes(k))};
  try{
    return JSON.stringify(readSettings(source,JSON.stringify(data)),null,2);
  }catch{return;}
}

export function SampleLink({source,profile=false}:{source:Source;profile?:boolean}){
  const t=useText();
  const raw=profile?JSON.stringify(starter(source),null,2):samples[source].replace(/\r\n/g,"\n");
  const ext=profile?"json":packages[source].format;
  return <a className="kitDownload" href={!profile&&source==="mapped_xlsx"?workbook:"data:application/octet-stream;charset=utf-8,"+encodeURIComponent(raw)}
    download={profile?source+".json":(isMapped(source)?"results.":"office.")+ext}>
    <Download/><span>{profile?t("Download "):""}<bdi dir="ltr">{profile?source+".json":source==="mapped_installed"?t("Office log v1 · TXT"):t(sources[source].name)+" "+sources[source].format}</bdi></span></a>;
}
export function ReaderKit({manager}:{manager:boolean}){
  const t=useText();
  return <section className="kitPanel" aria-label={t("Reader downloads")}>
    <div><strong>{manager?t("Reader templates & example results"):t("Example results")}</strong>
      <small>{manager?t("Download a JSON template, then open its library to import settings. XML, JSONL and CSV are sample reports."):t("Upload XML, JSONL or CSV from Evidence inside a test engagement.")}</small></div>
    <SampleLink source="nmap"/><SampleLink source="nuclei"/><SampleLink source="csv"/>
    {manager&&<><SampleLink source="nmap" profile/><SampleLink source="nuclei" profile/><SampleLink source="csv" profile/></>}
  </section>;
}
