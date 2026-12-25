import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Cpu,RefreshCw} from "lucide-react";
import type {Choice,Editor,FrozenItem,Report,Suggestion,SuggestionItem,SuggestionItemPage,SuggestionPage} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";

type Props={
  report:Report;period:string;editor:Editor;items:FrozenItem[];initial:number;
  back:()=>void;update:(next:Editor)=>void;guard:(dirty:boolean)=>void;
};

/** Read progress separately from the manual editor. Never replay writes on a timer. */
export function Assistance({report,period,editor,items,initial,back,update,guard}:Props){
  const t=useText();
  const path="decisions/"+report.decision_id+"/suggestions";
  const [history,list]=useState<Suggestion[]>(),[entries,show]=useState<SuggestionItem[]>([]);
  const [selected,select]=useState<string[]>(()=>items[initial]?[items[initial].item_id]:[]);
  const [busy,wait]=useState(false),[error,fail]=useState(""),[reload,refresh]=useState(0);
  const [edit,change]=useState<{id:string;body:string}>();
  const [status,setStatus]=useState(editor.assistant);
  const key=useRef({signature:"",id:""});
  const active=history?.[0],working=active?.state==="queued"||active?.state==="working";
  const success=active?.state==="succeeded";
  const title=(id:string)=>{
    const index=items.findIndex(r=>r.item_id===id);
    return "F-"+String(index+1).padStart(3,"0")+" · "+(items[index]?.title??t("Unknown item"));
  };
  useEffect(()=>guard(busy||!!edit),[busy,edit,guard]);
  useEffect(()=>{
    let stopped=false,timer=0;
    async function check(){
      try{
        const page=await api<SuggestionPage>(path+"?limit=10",{period});
        if(stopped)return;
        const latest=page.items[0];
        const response=latest?.state==="succeeded"?
          await api<SuggestionItemPage>("suggestions/"+latest.id+"/items",{period}):undefined;
        if(stopped)return;
        list(page.items);show(response?.items??[]);
        if(["queued","working"].includes(latest?.state))timer=window.setTimeout(check,1200);
      }catch{if(!stopped)fail("Unable to read request status. Check your assignment and refresh.");}
    }
    if(!busy)void check();
    return ()=>{stopped=true;window.clearTimeout(timer);};
  },[path,period,busy,reload]);

  async function sync(){
    const next=await api<Editor>("reports/"+report.id+"/editor",{period});
    setStatus(next.assistant);update(next);
  }
  async function run(route?:string,body?:object,version?:number){
    if(busy)return;
    wait(true);fail("");
    try{
      if(route){
        const signature=JSON.stringify([route,body,version]);
        if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
        await api(route,{method:"POST",period,key:key.current.id,version,body});
        change(undefined);
      }
      await sync();
      key.current={signature:"",id:""};
      refresh(v=>v+1);
    }catch(e){
      if(e instanceof Fault)key.current={signature:"",id:""};
      fail("Could not confirm this action. Refresh to check the current revision before retrying.");
    }finally{wait(false);}
  }
  function choose(entry:SuggestionItem,choice:Choice["choice"]){
    const prior=editor.recommendations.find(r=>r.item_id===entry.item_id);
    if(choice!=="rejected"&&prior&&!window.confirm(t("Replace the existing recommendation for this finding?")))return;
    const data:Choice={choice,report_version:editor.version,...(choice==="edited"?{body:edit!.body.trim()}:{})};
    void run("suggestion-items/"+entry.id+"/choice",data,entry.version);
  }
  return <article className="rvCard rvAssistant">
    <h2><Cpu/>{t("Local assistant")} <small>{active?.model_release??status?.model_release}</small></h2>
    <div className="rvScroll">
      <div className="rvModel" role="status">
        <strong>{success?t("Review proposals"):working?t("Request")+" "+t(active.state):
          !status?.enabled?t("Disabled by manager"):status.ready?t("Model available"):t("Model unavailable")}</strong>
        <button disabled={busy||!!edit} onClick={()=>run()}><RefreshCw/>{t("Refresh")}</button>
      </div>
      {error&&<p role="alert">{t(error)}</p>}
      {!history?<p>{t("Checking request history…")}</p>:success?entries.map(entry=>{
        const pending=entry.choice==="pending";
        return <section className="rvProposal" data-choice={entry.choice} key={entry.id}>
          <h3>{title(entry.item_id)}</h3>
          <small>{t("Local suggestion ·")} {t(entry.choice)}</small>
          <details><summary>{t("Evidence and saved text")}</summary>
            {items.find(i=>i.item_id===entry.item_id)?.evidence.map((e,i)=>
              <p key={i}>{e.field} · {e.locator}</p>)}
            <p dir="auto">{editor.recommendations.find(r=>r.item_id===entry.item_id)?.body??t("No saved recommendation")}</p>
          </details>
          {edit?.id===entry.id?<textarea aria-label={t("Edited recommendation")} rows={5} maxLength={4000}
            disabled={busy} value={edit.body} onChange={e=>change({...edit,body:e.target.value})}/>:<p dir="auto">{entry.proposal}</p>}
          {pending&&(edit?.id===entry.id?<div className="rvActions">
            <button disabled={busy} onClick={()=>change(undefined)}>{t("Discard edit")}</button>
            <button data-apply-edit disabled={busy||!edit.body.trim()} className="rvPrimary" onClick={()=>choose(entry,"edited")}>{t("Apply edit")}</button>
          </div>:<div className="rvActions">
            <button data-reject disabled={busy||!!edit} onClick={()=>choose(entry,"rejected")}>{t("Reject")}</button>
            <button data-edit-suggestion disabled={busy||!!edit} onClick={()=>change({id:entry.id,body:entry.proposal})}>{t("Edit")}</button>
            <button data-keep disabled={busy||!!edit} className="rvPrimary" onClick={()=>choose(entry,"kept")}>{t("Use recommendation")}</button>
          </div>)}
        </section>;
      }):working?<p>{t("The model is preparing guidance. Return to manual editing at any time. Your report stays unchanged until you apply a proposal.")}</p>:<>
        {active&&<p>{t("Last request ·")} {t(active.state)}{t(". The saved report is unchanged.")}</p>}
        <p>{t("Choose up to four findings for one successful request. Only temporary IDs, categories, severity and verdicts go to LM Studio.")}</p>
        {items.map(r=><label key={r.item_id} className="rvRow">
          <input type="checkbox" checked={selected.includes(r.item_id)} disabled={busy||(!selected.includes(r.item_id)&&selected.length>=4)}
            onChange={e=>select(e.target.checked?[...selected,r.item_id]:selected.filter(k=>k!==r.item_id))}/>
          {title(r.item_id)}
        </label>)}
      </>}
      {success&&entries.length<items.length&&<details><summary>{items.length-entries.length} {t("findings outside this request")}</summary>
        {items.filter(i=>!entries.some(e=>e.item_id===i.item_id)).map(i=><p key={i.item_id}>{title(i.item_id)}</p>)}
        <small>{t("Use the manual editor. This decision already has a successful request.")}</small>
      </details>}
      {!!history?.length&&<details><summary>{t("Recent requests")}</summary>{history.map(r=>
        <p key={r.id}>{t(r.state)} · {r.model_release} · {r.id.slice(0,8)}</p>)}</details>}
    </div>
    <div className="rvActions">
      <button data-manual disabled={busy} onClick={()=>{if(!edit||window.confirm(t("Discard the edited suggestion?")))back();}}>{t("Manual editor")}</button>
      {working?<button data-cancel-assist disabled={busy} onClick={()=>run("suggestions/"+active.id+"/cancel",
        {reason:"Cancelled by reviewer"},active.version)}>{t("Cancel request")}</button>:success?
        <strong>{entries.filter(r=>r.choice==="pending").length} {t("pending")}</strong>:
        <button data-request-assist disabled={busy||!history||!status?.ready||!selected.length||!!error} className="rvPrimary"
          onClick={()=>run(path,{snapshot_id:report.snapshot_id,items:selected})}>{t("Request guidance ·")} {selected.length}/4</button>}
    </div>
  </article>;
}
