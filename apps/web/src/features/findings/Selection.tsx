import {useEffect,useRef,useState} from "react";
import {Bookmark,X} from "lucide-react";
import type {Engagement,Finding} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {Fault} from "../access/api";
import {register} from "./data";

export function useSelection(scope:string){
  const [selection,set]=useState<{scope:string;ids:Set<string>}>();
  const ids=selection?.scope===scope?selection.ids:new Set<string>();
  useEffect(()=>{set(undefined);},[scope]);
  function choose(rows:Finding[],add:boolean){
    const next=new Set(ids);
    for(const row of rows)if(add)next.add(row.id);else next.delete(row.id);
    set({scope,ids:next});
  }
  return {ids,choose,clear:()=>set(undefined)};
}

type Props={job:Engagement;selection:ReturnType<typeof useSelection>;rows:Finding[];query:string;order:string;
  bookmark:(selected:Set<string>)=>void};
export function SelectionBar({job,selection,rows,query,order,bookmark}:Props){
  const t=useText();
  const [busy,wait]=useState(false),[error,fail]=useState(false);
  const ongoing=useRef<AbortController|null>(null);
  useEffect(()=>()=>ongoing.current?.abort(),[job.id,job.period_id,query,order,selection.ids]);
  async function mark(){
    const controller=new AbortController();
    ongoing.current=controller;
    wait(true);fail(false);
    try{
      // Re-read the authorized set before changing even local bookmarks. Reject a stale selection as a unit.
      const current=await register("engagements/"+job.id,job.period_id,query,order,controller.signal);
      controller.signal.throwIfAborted();
      const versions=new Map(current.rows.map(row=>[row.id,row.version]));
      const picked=rows.filter(row=>selection.ids.has(row.id));
      if(picked.length!==selection.ids.size||picked.some(r=>!versions.has(r.id)||versions.get(r.id)!==r.version))
        throw Error("Stale selection");
      bookmark(selection.ids);selection.clear();
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof Fault&&[401,403,404].includes(e.status)){
        selection.clear();
        window.dispatchEvent(new Event("live-revoked"));
      }else fail(true);
    }finally{wait(false);}
  }
  return <div className="bulkBar" data-picked={selection.ids.size}>
    <strong>{selection.ids.size} {t("selected")}</strong>
    <button data-pick-all="" disabled={busy} onClick={()=>selection.choose(rows,true)}>{t("Select all matches")} · {rows.length}</button>
    <button data-bookmark-picked="" disabled={busy} onClick={mark}><Bookmark/>{t("Bookmark selection")}</button>
    <button data-clear-picked="" aria-label={t("Clear selection")} onClick={selection.clear}><X/></button>
    {error&&<small role="alert">{t("Cannot verify selection. Refresh the list.")}</small>}
  </div>;
}
