import {useEffect, useState} from "react";
import type {Batch, Engagement, Finding, Occurrence, Summary} from "../../../../../docs/api/contracts";
import {formatTimestamp as stamp} from "../../locale";
import {api,Fault} from "../access/api";
import {all, type Reference} from "../assets/data";

export type {Reference};
export type Change = (changes: Record<string,string>, replace?:boolean)=>void;
export const short = (id:string)=>id.slice(0,8);
export {stamp};
export const label = (row:Batch)=>row.reference+" · "+short(row.id)+" · v"+row.version+" · "+stamp(row.observed_at);
export const levels = ["critical","high","medium","low","info","unknown"] as const;
export const filters = ["q","severity","verdict","asset_id","reading_id","batch_id","operation_id","attempt_id"];
export function destination(query:URLSearchParams,changes:Record<string,string>){
  const next=new URLSearchParams(query);
  for(const [name,text] of Object.entries(changes))if(text)next.set(name,text);else next.delete(name);
  return "?"+next;
}
export const reset = {page:"",finding:"",occurrence:"",observation:"",field:""};

/** Ignore late responses on route, filter and assignment changes, even before effect cleanup. */
export function useResult<T>(key:string, load:(signal:AbortSignal)=>Promise<T>):{value?:T; failed?:boolean}{
  const [result,set] = useState<{key:string; value?:T; failed?:boolean}>();
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    load(signal).then(value=>{if(!signal.aborted)set({key,value});})
      .catch(()=>{if(!signal.aborted)set({key,failed:true});});
    return ()=>controller.abort();
  },[key]);
  return result?.key===key ? result : {};
}

export async function assignment({caseId,period}:Reference){
  const path="engagements/"+caseId;
  const job=await api<Engagement>(path,{period});
  return job.id===caseId&&job.period_id===period?job:undefined;
}

export async function context(scope:Reference,signal:AbortSignal){
  const {caseId,period}=scope;
  const job=await assignment(scope);
  if(!job)throw Error("Assignment changed");
  const path="engagements/"+caseId;
  const batches=await all<Batch>(path+"/batches",period,signal);
  return {job,batches,path};
}

/** Coalesce live invalidations. Totals can refresh without replacing the record being reviewed. */
export function useTotals(path:string,period:string,initial?:Summary){
  const [update,set]=useState<{initial:Summary;counts:Summary}>();
  useEffect(()=>{
    if(!initial)return;
    let timer:number|undefined,closed=false,sequence=0;
    const schedule=()=>{
      if(timer!==undefined||document.hidden||!navigator.onLine)return;
      timer=window.setTimeout(async()=>{
        timer=undefined;
        const current=++sequence;
        try{
          const counts=await api<Summary>(path,{period});
          if(!closed&&current===sequence)set({initial,counts});
        }catch(error){
          if(!closed&&current===sequence&&error instanceof Fault&&[403,404].includes(error.status))
            window.dispatchEvent(new Event("live-revoked"));
        }
      },400);
    };
    // A hidden tab misses live updates. Refresh counts without remounting the verdict editor.
    document.addEventListener("visibilitychange",schedule);
    window.addEventListener("live-operations",schedule);
    return ()=>{
      closed=true;clearTimeout(timer);
      document.removeEventListener("visibilitychange",schedule);
      window.removeEventListener("live-operations",schedule);
    };
  },[path,period,initial]);
  return update&&initial===update.initial?update.counts:initial;
}

export async function register(path:string,period:string,query:string,order:string,signal:AbortSignal){
  // Keep sibling severity counts available when the user selects a card.
  const listParams=new URLSearchParams(query);
  listParams.delete("severity");
  listParams.set("order",order);
  const read=()=>all<Finding>(path+"/findings?"+listParams,period,signal);
  const [rows,counts]=await Promise.all([
    read().catch(error=>{
      // Discard the entire partial window and retry once if the authorized order changed.
      if(error instanceof Fault&&error.problem.code==="invalid_cursor"&&!signal.aborted)return read();
      throw error;
    }),
    api<Summary>(path+"/summary"+query,{period})
  ]);
  return {rows,counts};
}

export async function appearances(id:string,{caseId,period}:Reference,signal:AbortSignal){
  const path="findings/"+encodeURIComponent(id);
  const scope="?engagement_id="+encodeURIComponent(caseId);
  const [row,items]=await Promise.all([
    api<Finding>(path+scope,{period}),
    all<Occurrence>(path+"/occurrences"+scope,period,signal)
  ]);
  if(row.id!==id || !items.length)throw Error("Finding is no longer visible");
  items.sort((a,b)=>(b.observed_at??"").localeCompare(a.observed_at??""));
  return {row,items};
}
