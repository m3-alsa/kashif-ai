import {useText} from "../../locale";
import {useRef, useState} from "react";
import {ArrowLeft, ArrowRight, GitCompare} from "lucide-react";
import type {Batch, BatchDiff} from "../../../../../docs/api/contracts";
import {api, Fault} from "../access/api";
import {label, short, useResult, type Change, reset} from "./data";
import type {Finding} from "../../../../../docs/api/contracts";
import {all} from "../assets/data";

type Props={path:string; period:string; batches:Batch[]; change:Change; active:boolean};
export function Compare({path,period,batches,change,active}:Props){
  const t=useText();
  const [left,baseline]=useState(""), [right,candidate]=useState("");
  const [diff,show]=useState<BatchDiff>();
  const [busy,wait]=useState(false), [error,fail]=useState("");
  const intent=useRef("");
  const {value,failed}=useResult(diff ? left+right : "empty",async signal=>{
    if(!diff)return;
    const load=async (id:string)=>{
      const rows=await all<Finding>(path+"/findings?batch_id="+id,period,signal);
      return new Map(rows.map(row=>[row.id,row]));
    };
    const [before,after]=await Promise.all([load(left),load(right)]);
    return {before,after};
  });
  function inspect(id:string,windowId:string){
    change({...reset,focus:"",pinned:"",view:"",q:"",severity:"",verdict:"",asset_id:"",reading_id:"",
            operation_id:"",attempt_id:"",finding:id,batch_id:windowId});
  }
  const a=batches.find(b=>b.id===left), b=batches.find(b=>b.id===right);
  function pick(side:"left"|"right",id:string){
    (side==="left"?baseline:candidate)(id);
    intent.current="";
    show(undefined);
    fail("");
  }
  async function run(){
    if(!a||!b||busy||a.id===b.id)return;
    wait(true);
    fail("");
    intent.current ||= crypto.randomUUID();
    try{
      const result=await api<BatchDiff>("batches/"+b.id+"/comparisons",{
        method:"POST",period,key:intent.current,version:b.version,
        body:{baseline_id:a.id,baseline_version:a.version}
      });
      show(result);
    }catch(err){
      if(err instanceof Fault)intent.current="";
      fail(err instanceof Fault && err.problem.code==="version_conflict" ?
        "Batch changed. Refresh before comparing." :
        "Comparison unavailable. Check access and an applied reading in both batches.");
    }finally{wait(false);}
  }
  const picker=(side:"left"|"right",selected?:Batch)=>
    <label>{side==="left"?t("Baseline"):t("Later batch")}
      <select disabled={busy} data-baseline={side==="left"||undefined} data-candidate={side==="right"||undefined}
        value={selected?.id??""} onChange={e=>pick(side,e.target.value)}>
        <option value="">{t("Select a batch")}</option>
        {batches.map(row=><option key={row.id} value={row.id}>{label(row)}</option>)}
      </select>
      <small>{selected?selected.source+" · "+t(selected.completeness):t("Choose a window with applied evidence")}</small>
    </label>;
  if(!active)return null;
  return <section className="frCompare">
    <div className="frLine"><button onClick={()=>change({view:""})}><ArrowLeft/> {t("Findings")}</button>
      <strong>{t("Compare evidence batches")}</strong><small>{t("All findings in both windows")}</small></div>
    <div className="frPick">{picker("left",a)}<ArrowRight/>{picker("right",b)}
      <button data-run className="frPrimary" disabled={!a||!b||left===right||busy||!!diff} onClick={run}>
        <GitCompare/>{busy?t("Saving…"):t("Save comparison")}</button></div>
    {error||failed?<p role="alert">{t(error||"Cannot load finding labels.")}</p>:
      diff?<><div data-diff className="frExplain"><b>{t(diff.scope)}</b> {t(diff.rationale)}</div>
        <div className="frColumns">
          {(["persistent","added","absent"] as const).map(key=>{
            const known=diff.scope==="full"||key==="persistent";
            const text=key==="persistent"?"In both":key==="added"?"New":"Absent · verify";
            return <section key={key}><h3>{t(text)} <b>{known?diff[key].length:"—"}</b></h3>
              {!known?<p>{t("Insufficient coverage")}</p>:!value?<p>{t("Loading source details…")}</p>:diff[key].map(id=>{
                const before=key==="added"?undefined:value.before.get(id);
                const after=key==="absent"?undefined:value.after.get(id);
                return <article key={id} className="frPair">
                  <bdi>{after?.title??before?.title??short(id)}</bdi>
                  <div>{[before,after].map((row,index)=>
                    <button key={index} disabled={!row} onClick={()=>inspect(id,index?right:left)}>
                      <small>{index?t("Later"):t("Baseline")}</small>
                      {row?<span className="frBadge" data-level={t(row.severity)}>{t(row.severity)}</span>:"—"}
                    </button>)}</div>
                </article>;
              })}
            </section>;
          })}
        </div></>:<p className="frHint">{batches.length<2?t("Two evidence batches are required."):
          t("Use comparable windows in chronological order. A missing record never closes a finding.")}</p>}
  </section>;
}
