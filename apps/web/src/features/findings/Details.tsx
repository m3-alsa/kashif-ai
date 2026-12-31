import {useText} from "../../locale";
import {ArrowLeft, BookOpen, Network} from "lucide-react";
import {Link, useSearchParams} from "react-router";
import type {Batch, Finding, Observation, Source} from "../../../../../docs/api/contracts";
import {useCitationPosition,type Position} from "./navigation";
import {Review} from "./Review";
import {api} from "../access/api";
import {appearances, destination, label, short, stamp, useResult, type Change, type Reference} from "./data";

function Origin({source,scope,back}:{source:Source; scope:Reference; back:()=>void}){
  const t=useText();
  const {value,failed}=useResult(source.observation_id,()=>api<Observation>(
    "observations/"+source.observation_id,{period:scope.period}));
  const reading="/files?"+new URLSearchParams({case:scope.caseId,period:scope.period,
    batch:source.batch_id,receipt:source.receipt_id,reading:source.reading_id});
  const field=value?.normalized.find(item=>item.key===source.field);
  const path=value?.field_sources.find(item=>item.key===source.field)?.value;
  return <section data-origin>
    <button onClick={back}><ArrowLeft/> {t("All citations")}</button>
    <h3>{source.field}</h3>
    {failed?<p role="alert">{t("Source unavailable.")}</p>:!value?<p>{t("Verifying observation…")}</p>:
      value.id!==source.observation_id || !field || path!==source.locator ?
        <p role="alert">{t("Could not verify the original field.")}</p>:
        <><div className="frValue k-terminal"><small>{t("Reported value")}</small><strong className="k-terminal__highlight"><bdi>{field.value}</bdi></strong>
          <code dir="ltr">{path}</code></div>
        <Link className="sourceReading" data-source-reading="" to={reading}><BookOpen/>{t("Open evidence reading")}</Link>
        <dl>{[["Observed",stamp(value.observed_at)],["Receipt",source.receipt_id],
          ["Reading",source.reading_id],["Observation",source.observation_id],["Job",source.job_id],
          ["Input",source.input_id],["Attempt",source.attempt_id]].map(([name,item])=>
          item&&<div key={name}><dt>{t(name!)}</dt><dd>{item}</dd></div>)}</dl></>}
  </section>;
}

type Props={saved?:Position;analyst:boolean; reload:()=>void; active:Finding; id:string; batches:Batch[]; scope:Reference; change:Change};
export function Details({saved,analyst,reload,active,id,batches,scope,change}:Props){
  const t=useText();
  const [query]=useSearchParams();
  const {value,failed}=useResult(id,signal=>appearances(id,scope,signal));
  const citation=useCitationPosition(saved,!!value);
  if(failed)return <p role="alert">{t("Finding unavailable. Refresh to verify its sources.")}</p>;
  if(!value)return <p role="status">{t("Checking occurrences…")}</p>;
  const {row,items}=value;
  const selected=query.get("occurrence"), observation=query.get("observation");
  const occurrence=selected?items.find(item=>item.id===selected):
    items.find(item=>item.batch_id===query.get("batch_id") ||
      item.sources.some(s=>s.reading_id===query.get("reading_id")))??items[0];
  const clear={observation:"",field:""};
  const back=()=>change(clear,true);
  if(!occurrence)return <button onClick={()=>change({...clear,occurrence:""})}>{t("Show current occurrences")}</button>;
  const originBatch=batches.find(b=>b.id===occurrence.batch_id);
  const source=occurrence.sources.find(s=>s.observation_id===observation&&s.field===query.get("field"));
  if(observation)return source?<Origin key={observation} source={source} scope={scope} back={back}/>:
    <><p role="alert">{t("This citation is no longer current.")}</p><button onClick={back}>{t("Show current sources")}</button></>;
  const receipts=new Set(occurrence.sources.map(s=>s.receipt_id));
  const records=new Set(occurrence.sources.map(s=>s.observation_id));
  const asset="/assets?"+new URLSearchParams({case:scope.caseId,period:scope.period,
    asset:query.get("asset_id")||row.asset_id});
  return <>
    <div className="frLine"><small>{t("Finding ·")} {short(id)}</small><Link to={asset}><Network/> {t("View asset")}</Link></div>
    <h2><bdi>{active.title}</bdi></h2>
    <div className="frLine"><span>{t("Source severity")} <b>{t(active.severity)}</b></span>
      <span>{t("Team verdict")} <b>{t(row.verdict.replace("_"," "))}</b></span></div>
    <Review row={row} scope={scope} occurrence={occurrence} analyst={analyst} reload={reload}>
    <label>{t("Occurrences ·")} {items.length}
      <select aria-label={t("Occurrence")} value={occurrence.id} onChange={e=>change({...clear,occurrence:e.target.value,
        batch_id:items.find(item=>item.id===e.target.value)?.batch_id??"",asset_id:"",reading_id:"",
        operation_id:"",attempt_id:"",severity:"",q:"",page:"",finding:id})}>
        {items.map(item=>{
          const batch=batches.find(b=>b.id===item.batch_id);
          return <option key={item.id} value={item.id}>{batch?label(batch):short(item.batch_id)+" · "+stamp(item.observed_at)}</option>;
        })}
      </select>
    </label>
    {originBatch&&<small data-origin-batch>{t("Imported file")} · <bdi>{originBatch.source}</bdi> · {t(originBatch.completeness)} · {stamp(occurrence.observed_at)}</small>}
    <div ref={citation} className="frLine"><h3>{t("Field sources")}</h3><small>{receipts.size} {receipts.size===1?t("file"):t("files")} · {records.size} {records.size===1?t("record"):t("records")}</small></div>
    {Array.from(records,record=>{
      const fields=occurrence.sources.filter(s=>s.observation_id===record);
      const first=fields[0];
      return <section className="frRecord k-terminal" key={record}>
        <small>{t("Receipt")} {short(first.receipt_id)} {t("· Reading")} {short(first.reading_id)}
          {first.attempt_number?" "+t("· Attempt")+" "+first.attempt_number:""}</small>
        {fields.map(s=><Link data-source={record+":"+s.field} key={s.field} preventScrollReset
          to={destination(query,{finding:id,occurrence:occurrence.id,observation:record,field:s.field})}>
          <BookOpen/><b dir="ltr">{s.field}</b><code dir="ltr">{s.locator}</code></Link>)}
      </section>;
    })}
    </Review>
  </>;
}
