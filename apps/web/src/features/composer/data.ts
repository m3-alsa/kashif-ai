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
export type CaseData={files:EvidenceFile[];job:Engagement; scope:Scope; tasks:Task[]; task?:Task; pins:Pin[]};

async function pages<T>(path:string,period?:string) {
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

export async function load(id:string,period:string,selected:string|null):Promise<CaseData> {
  const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if(!uuid.test(id)||!uuid.test(period))throw Error("Invalid link");
  const path="engagements/"+id;
  const job=await api<Engagement>(path,{period});
  const [scope,tasks]=await Promise.all([api<Scope>(path+"/scope",{period}),pages<Task>(path+"/tasks",period)]);
  if(!selected)return {job,scope,tasks,pins:[],files:[]};
  // Check membership first so a pasted link cannot display another case's work under this heading.
  if(selected!=="new"&&!tasks.some(t=>t.id===selected))throw Error("Unknown task");
  const task=selected==="new"?undefined:await api<Task>("tasks/"+selected,{period});
  const [readers,batches]=await Promise.all([pages<Reader>("readers"),pages<Batch>(path+"/batches",period)]);
  const files:EvidenceFile[]=[];
  for(const batch of batches){
    const receipts=await pages<Receipt>("batches/"+batch.id+"/receipts",period);
    files.push(...receipts.map(r=>({...r,batch})));
  }
  const pins:Pin[]=[];
  for(const reader of readers.filter(r=>r.active)){
    const profiles=await pages<Profile>("readers/"+reader.id+"/versions");
    for(const profile of profiles){
      if(profile.state==="published"&&compatible(reader.source as Source,profile))
        pins.push({reader,profile,available:true});
    }
  }
  // A retired or disabled revision remains readable but is never offered on a new operation.
  for(const row of task?.rows??[]){
    const pin=row.profile_version_id;
    if(!pin||pins.some(p=>p.profile.id===pin))continue;
    const profile=await api<Profile>("profiles/"+pin);
    const reader=readers.find(r=>r.id===profile.profile_id);
    if(reader)pins.push({reader,profile,available:false});
  }
  return {job,scope,tasks,task,pins,files};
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
