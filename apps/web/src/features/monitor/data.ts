import type {OperationAction,TaskAction,Task,Operation} from "../../../../../docs/api/contracts";

export type Row=Pick<Operation,"id"|"state"|"reason"|"position"|"source"|"version">&{
  done:number; total:number; parents:string[];
};
export type Run=Pick<Task,"id"|"name"|"number"|"policy"|"state"|"version">&{
  engagement_id:string;scenario:string;rows:Row[];job_id:string;last_seq:number;last_reason:string;
  decisions:{id:string;actor:string;reason:string;action:string;at:string;operation_id:string|null}[];
};
export type Verb=TaskAction["action"]|OperationAction["action"];
export type Intent={action:Verb;row?:Row;version:number;affected:number;downstream:number};
export const captions:Record<Verb,string>={pause:"Pause",resume:"Resume",cancel:"Cancel",skip:"Skip",
  retry:"Retry",reconcile:"Match receipt"};
export const terminal=["completed","partial","cancelled","failed"];
export const groups=[
  ["all","All operations"],["active","In progress"],["queued","Waiting / paused"],["ok","Completed"],
  ["attention","Needs review"],["gaps","Coverage gaps"]
];
export function group(r:Row){
  if(r.reason==="unknown"||r.state==="failed")return "attention";
  if(r.state==="partial"||r.state==="cancelled"||r.state==="skipped")return "gaps";
  if(r.state==="completed")return "ok";
  return ["running","pausing","cancelling"].includes(r.state)?"active":"queued";
}
export const stamp=(date:string)=>new Date(date).toLocaleTimeString(document.documentElement.lang==="ar"?"ar-EG":"en-GB");
export const title=(s:string)=>s.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
export const name=(r:Pick<Row,"source">)=>r.source==="nmap"?"Nmap XML":r.source==="csv"?"CSV":r.source==="nuclei"?"Nuclei JSONL":
  r.source?.startsWith("mapped_")?"Findings · "+r.source.slice(7).toUpperCase():"Unassigned";
const reasons:Record<string,string>={
  cancel_requested:"Cancellation requested",dependency_lost:"Required predecessor was cancelled or skipped",
  authority_or_reader:"Check assignment and reader availability",
  checkpoint:"Checkpoint saved",decision:"Waiting for a decision",capacity:"Waiting for capacity",
  sample_failure:"Simulated failure",backoff:"Retry after 5 seconds",manual_skip:"Skipped by analyst",
  unknown:"Receipt check required",safe_point:"Waiting for a safe point"
};
// Only workflow codes are labels. Analyst-entered retry reasons remain verbatim.
export function reasonLabel(code:string){
  return Object.hasOwn(reasons,code)?reasons[code]:title(code);
}

export function reason(r:Row,byId:ReadonlyMap<string,Row>,t:(s:string)=>string=s=>s){
  if(r.reason==="dependency")return t("Waiting for ")+r.parents.map(id=>byId.get(id))
    .filter(p=>p?.state!=="completed").map(p=>p?"#"+p.position:"—").join(", ");
  return r.reason?t(reasonLabel(r.reason)):"";
}

export function available(run:Run,row?:Row):Verb[]{
  if([...terminal,"cancelling","pausing"].includes(run.state))return [];
  if(run.rows.some(r=>r.reason==="unknown"))return row?.reason==="unknown"?["reconcile"]:[];
  if(!row){
    if(run.state==="waiting"&&run.rows.some(r=>r.state==="failed"))return ["cancel"];
    return [run.state==="paused"||run.state==="waiting"?"resume":"pause","cancel"];
  }
  if(run.state==="paused"||["paused","skipped","completed","partial","cancelled","cancelling"].includes(row.state))return [];
  if(row.state==="failed")return ["retry","skip"];
  return ["waiting","queued"].includes(row.state)?["skip","cancel"]:["cancel"];
}

export function intent(run:Run,action:Verb,row?:Row):Intent{
  const affected=run.rows.filter(r=>!["completed","partial","skipped","cancelled"].includes(r.state)).length;
  const seen=new Set(row?[row.id]:[]);
  for(const id of seen)for(const r of run.rows)if(r.parents.includes(id))seen.add(r.id);
  return {action,row,version:(row??run).version,affected:row?1:affected,downstream:row?seen.size-1:0};
}
