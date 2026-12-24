import type {Engagement,Scope,Batch,Receipt,Task,TaskInput,Profile,Reader,Row,Edge} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {compatible,type Source} from "../readers/library";

export const samples = {
  nmap:{id:"00000000-0000-4000-8000-000000000001",name:"Office inventory.xml"},
  nuclei:{id:"00000000-0000-4000-8000-000000000002",name:"Office review.jsonl"}
};
export const policies = {
  wait:"Wait for review",continue_independent:"Continue independent rows",stop_remaining:"Stop remaining rows"
};
export type Pin={reader:Reader; profile:Profile; available:boolean};
export type EvidenceFile=Receipt&{batch:Batch};
export type CaseData={files:EvidenceFile[];job:Engagement; scope:Scope; tasks:Task[]; task?:Task; pins:Pin[];readers:Reader[]};
export type Mode="training"|"evidence";
const sampleIds=new Set(Object.values(samples).map(s=>s.id));
export function inputMode(row:Pick<Row,"inputs">):Mode|undefined {
  const ref=row.inputs?.[0]?.receipt_id;
  return ref?(sampleIds.has(ref)?"training":"evidence"):undefined;
}
export function origin(rows:Pick<Row,"inputs">[]){
  const modes=new Set(rows.map(inputMode).filter(Boolean));
  return modes.size>1?"Mixed inputs":modes.has("training")?"Training":modes.has("evidence")?"Saved evidence":"No inputs";
}

export async function pages<T>(path:string,period?:string) {
  const result:T[]=[];
  let cursor:string|null=null;
  do {
    const query=new URLSearchParams({limit:"100"});
    if(cursor) query.set("cursor",cursor);
    const page:{items:T[];next_cursor:string|null}=await api(path+"?"+query,{period});
    result.push(...page.items);
    cursor=page.next_cursor;
  } while(cursor);
  return result;
}

// A draft may pin the same file many times. Bound concurrency for large imports.
async function collect<T,U>(items:T[],fetch:(item:T)=>Promise<U>){
  const results:U[]=[];
  let next=0;
  async function worker(){
    while(next<items.length){
      const i=next++;
      results[i]=await fetch(items[i]);
    }
  }
  await Promise.all(Array.from({length:Math.min(4,items.length)},worker));
  return results;
}

async function pinnedFiles(task:Task|undefined,path:string,period:string){
  const ids=new Set(task?.rows.flatMap(row=>row.inputs.map(i=>i.receipt_id)).filter(id=>!sampleIds.has(id)));
  if(!ids.size)return [];
  const batches=await pages<Batch>(path+"/batches",period);
  return collect([...ids],async id=>{
    const file=await api<Receipt>("receipts/"+id,{period});
    const batch=batches.find(b=>b.id===file.batch_id);
    if(!batch||file.id!==id)throw Error("Unscoped receipt");
    return {...file,batch};
  });
}

export async function published(readers:Reader[],sources:Set<string|null>){
  const active=readers.filter(r=>r.active&&sources.has(r.source));
  const groups=await collect(active,async reader=>{
    const profiles=await pages<Profile>("readers/"+reader.id+"/versions");
    return profiles.filter(p=>p.state==="published"&&compatible(reader.source as Source,p))
      .map(profile=>({reader,profile,available:true}));
  });
  return groups.flat();
}

export async function load(id:string,period:string,selected:string|null):Promise<CaseData> {
  const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if(!uuid.test(id)||!uuid.test(period))throw Error("Invalid link");
  const path="engagements/"+id;
  const job=await api<Engagement>(path,{period});
  const [scope,tasks]=await Promise.all([api<Scope>(path+"/scope",{period}),selected==="new"?[]:pages<Task>(path+"/tasks",period)]);
  if(!selected)return {job,scope,tasks,pins:[],files:[],readers:[]};
  // Check membership first so a pasted link cannot display another case's work under this heading.
  if(selected!=="new"&&!tasks.some(t=>t.id===selected))throw Error("Unknown task");
  const task=selected==="new"?undefined:await api<Task>("tasks/"+selected,{period});
  const [readers,files]=await Promise.all([pages<Reader>("readers"),pinnedFiles(task,path,period)]);
  const pins:Pin[]=await published(readers,new Set(task?.rows.map(r=>r.source)));
  // A retired or disabled revision remains readable but is never offered on a new operation.
  for(const row of task?.rows??[]){
    const pin=row.profile_version_id;
    if(!pin||pins.some(p=>p.profile.id===pin))continue;
    const profile=await api<Profile>("profiles/"+pin);
    const reader=readers.find(r=>r.id===profile.profile_id);
    if(reader)pins.push({reader,profile,available:false});
  }
  return {job,scope,tasks,task,pins,files,readers};
}

export function draft(task?:Task):TaskInput {
  if(!task)return {name:"",policy:"wait",rows:[],dependencies:[]};
  return {name:task.name,policy:task.policy,dependencies:task.dependencies,
    rows:task.rows.map(r=>({row_id:r.row_id,source:r.source??undefined,profile_version_id:r.profile_version_id??undefined,
      overrides:r.overrides,inputs:r.inputs}))};
}

export function problem(row:Row,pins:Pin[]){
  if(!row.profile_version_id)return "Choose a revision";
  if(!pins.find(p=>p.profile.id===row.profile_version_id)?.available)return "Review revision";
  if(!row.inputs?.length)return "Missing input";
  return "";
}

/** A provider that already depends on the selected row would create a cycle. */
export function dependents(id:string,edges:Edge[]){
  const seen=new Set([id]);
  for(const provider of seen)
    for(const edge of edges)if(edge.provider===provider)seen.add(edge.consumer);
  return seen;
}
