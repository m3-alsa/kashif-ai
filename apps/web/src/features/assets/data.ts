import {useEffect,useState} from "react";
import type {Asset,AssetFact,Engagement,Relation,Service,ServiceLink} from "../../../../../docs/api/contracts";
import {api} from "../access/api";

type Page<T>={items:T[];next_cursor:string|null};
export type Reference={caseId:string;period:string};
export type Inventory={job:Engagement;assets:Asset[];edges:Relation[]};
export type Details={services:Service[];facts:AssetFact[];links:ServiceLink[]};

export async function all<T>(path:string,period:string,signal:AbortSignal) {
  const rows:T[]=[];
  let cursor:string|null=null;
  do {
    signal.throwIfAborted();
    const query=new URLSearchParams({limit:"100"});
    if(cursor) query.set("cursor",cursor);
    const page:Page<T>=await api<Page<T>>(path+(path.includes("?")?"&":"?")+query,{period});
    rows.push(...page.items);
    cursor=page.next_cursor;
  } while(cursor);
  return rows;
}

/** A stale or revoked selection must never populate the next engagement. */
export function useInventory({caseId,period}:Reference) {
  const [inventory,set]=useState<Inventory>();
  const [error,fail]=useState(false);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    const clear=()=>{controller.abort();set(undefined);refresh(n=>n+1);};
    const root="engagements/"+caseId;
    async function load(){
      fail(false);
      if(document.hidden)return;
      const job=await api<Engagement>(root,{period});
      if(job.id!==caseId||job.period_id!==period)throw Error("Assignment changed");
      const [assets,relations]=await Promise.all([
        all<Asset>(root+"/assets",period,signal), all<Relation>(root+"/relations",period,signal)
      ]);
      const ids=new Set(assets.map(a=>a.id));
      const edges=relations.filter(r=>r.state!=="rejected"&&r.sources.length&&
        ids.has(r.from_asset_id)&&ids.has(r.to_asset_id));
      if(!signal.aborted)set({job,assets,edges});
    }
    void load().catch(()=>{if(!signal.aborted)fail(true);});
    document.addEventListener("visibilitychange",clear);
    window.addEventListener("live-revoked",clear);
    window.addEventListener("offline",clear);
    window.addEventListener("online",clear);
    return ()=>{
      controller.abort();
      document.removeEventListener("visibilitychange",clear);
      window.removeEventListener("live-revoked",clear);
      window.removeEventListener("offline",clear);
      window.removeEventListener("online",clear);
    };
  },[caseId,period,revision]);
  return {inventory,error,reload:()=>{set(undefined);refresh(n=>n+1);}};
}

/** Fetch citations and ports only for the selected host. */
export async function details(record:Asset,{caseId,period}:Reference,signal:AbortSignal):Promise<Details>{
  const asset=record.id;
  const root="assets/"+asset+"/";
  const scope="?engagement_id="+encodeURIComponent(caseId);
  const [services,facts,links]=await Promise.all([
    all<Service>(root+"services"+scope,period,signal),
    all<AssetFact>(root+"sources"+scope,period,signal),
    record.kind==="host"?all<ServiceLink>(root+"service-links"+scope,period,signal):[]
  ]);
  if([...services,...facts,...links].some(r=>r.asset_id!==asset))throw Error("Wrong asset");
  services.sort((a,b)=>a.port-b.port||a.transport.localeCompare(b.transport));
  return {services,facts,links};
}
