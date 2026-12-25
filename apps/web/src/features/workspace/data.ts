import type {Attempt,Layout,Operation,Window as Pin,Output} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {translate} from "../../locale";
import {title} from "../monitor/data";

export type {Layout,Pin};
export type HistoryItem=Pick<Attempt,"id"|"number"|"outcome"|"reason">&{
  started:string; ended:string|null; updated:string|null; output_id:string|null; job_id:string|null; outputs:Output[]; reading_id:string|null;
};
export type Item=Pick<Operation,"id"|"task_id"|"task_number"|"position"|"source"|"state"|"reason">&{
  task_name:string; release:string|null; profile:number|null; attempts:HistoryItem[];
  done:number|null; total:number|null; sample:boolean; integrity:Operation["integrity"]; health:Operation["health"];
  file:{id:string;name:string;number:number;batch_id:string;observed:string|null;received:string;coverage:string}|null;
};
export type Board={id:string;period_id:string;name:string;rows:Item[]};
export const labels:Record<string,string>={
  operation:"Operation",task:"Task",state:"Status",attempt:"Attempt",progress:"Progress",updated:"Last event",
  next:"Next step",activity:"Activity",stage:"Stage",reason:"Reason",profile:"Profile",release:"Reader version",
  health:"Availability",checked:"Health check",outputs:"Outputs",receipt:"Receipt",integrity:"Integrity",
  missing:"Missing",stored:"Stored at",reading:"Reading",host:"Host*",service:"Service*"
};
export const presets:Record<string,string[]>={
  Overview:["operation","task","state","progress","attempt","updated","next","activity","stage","outputs"],
  Monitoring:["operation","state","attempt","progress","reason","stage","updated","health","checked"],
  Evidence:["operation","outputs","receipt","integrity","missing","stored","reading","profile","release"],
  Comparison:["operation","host","service","attempt","state","updated","outputs","profile","release"],
  All:Object.keys(labels)
};
export const width=(c:string)=>c==="operation"?226:c==="task"?210:c==="updated"?172:140;
export const defaults:Layout={theme:"light",density:"comfortable",version:0,pinned:[],
  columns:presets.Overview,widths:presets.Overview.map(width)};
export async function preferences(){
  try{return await api<Layout>("preferences");}
  catch(error){if(error instanceof Fault&&error.problem.code==="not_found")return defaults;throw error;}
}
export const source=(r:Item)=>r.source==="nmap"?"Nmap XML":r.source==="csv"?"CSV":r.source==="nuclei"?"Nuclei JSONL":"Unassigned";
export const when=(s?:string|null)=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB",{
  month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"Unknown";
export const tag=(r:Item)=>"#"+r.task_number+"."+r.position;
export const group=(r:Item)=>r.state==="draft"?"draft":r.state==="completed"?"done":
  ["cancelled","skipped","partial","failed"].includes(r.state)||r.reason==="unknown"?"gap":
  ["queued","paused","waiting"].includes(r.state)?"waiting":"active";

// D06/D07 contract fixtures are never included in evidence counts or saved as evidence.
export function fixture(a:HistoryItem):Output{
  return {id:a.output_id!,attempt_id:a.id,ordinal:1,role:"preview",required:false,
    receipt_id:null,state:a.outcome==="completed"?"saved":a.ended?"partial":"expected",reason:a.reason};
}
export function values(r:Item){
  const a=r.attempts[0];
  const stage=group(r);
  const host=r.sample&&a?"Office-"+String(r.position).padStart(2,"0"):null;
  const service=r.sample&&a?(r.source==="nmap"?"Directory":"Web"):null;
  const cells:Record<string,string|number|null>={
    operation:source(r),task:r.task_name,state:title(r.state),attempt:a?.number??null,
    progress:r.total&&r.done!==null?r.done/r.total:null,updated:a?.updated??null,
    next:stage==="draft"?"Open draft":r.reason==="unknown"?"Check receipt":r.state==="failed"?"Review failure":
      r.state==="paused"?"Review pause":stage==="gap"?"Review gap":stage==="done"?"View history":"Monitor",
    activity:stage==="draft"?"Preparation":r.sample?"Training":"File reading",stage:title(stage),
    reason:r.reason?title(r.reason):null,release:r.release,profile:r.profile,host,service,
    outputs:a?r.sample?title(fixture(a).state):a.outputs.length:null,
    health:r.health?r.health.active?(r.health.stale?"Stale":title(r.health.readiness)):"Disabled":null,
    checked:r.health?.measured_at??null,
    receipt:r.file?"#"+r.file.number+" · "+r.file.name:null,integrity:r.file?title(r.integrity):null,
    missing:r.file&&a?.ended?a.outputs.filter(o=>o.required&&!o.receipt_id).length:null,
    stored:r.file?.received??null,reading:a?.reading_id?.slice(0,8)??null
  };
  return cells;
}
// Only translate controlled labels. Task names, identifiers and evidence are verbatim.
const terms=new Set(["state","reason","activity","stage","service","outputs","health","integrity","next"]);
export function display(key:string,value:string|number|null,t:(s:string)=>string){
  if(typeof value!=="string")return value;
  if(["updated","checked","stored"].includes(key))return t(when(value));
  return terms.has(key)?t(value):value;
}

export function matchesQuery(row:Item,query:string){
  if(!query)return true;
  const cells=values(row);
  return [row.id,tag(row),...Object.values(cells),...Object.entries(cells).map(([k,v])=>display(k,v,translate))]
    .join(" ").toLowerCase().includes(query);
}

export const tabs=["status","timeline","outputs","findings"] as const;

export function makePin(b:Board,r:Item,tab:Pin["tab"],a:HistoryItem|undefined):Pin{
  return {engagement_id:b.id,period_id:b.period_id,operation_id:r.id,tab,
    ...(a?{attempt_id:a.id}:{}),...(a?.output_id&&tab==="outputs"?{output_id:a.output_id}:{})};
}
// URLs store stable selectors only. Resolve them against a freshly authorized snapshot.
export function encode(pin:Pin){
  return [pin.operation_id,pin.tab,pin.attempt_id??""].join(".");
}
export function decode(b:Board,value:string){
  const [id,key,attempt]=value.split(".");
  const row=b.rows.find(r=>r.id===id),tab=tabs.find(t=>t===key);
  const a=row?.attempts.find(a=>a.id===attempt);
  if(!row||!tab||(attempt&&!a)||(tab==="outputs"&&!a?.output_id))return;
  // An older saved layout may still request a training preview on an evidence row.
  return makePin(b,row,tab,a);
}
