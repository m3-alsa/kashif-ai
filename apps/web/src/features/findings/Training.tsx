import {SectionTitle} from "../SectionTitle";
import {useText} from "../../locale";
import {useRef,useState} from "react";
import {useSearchParams} from "react-router";
import {Play,Layers3,Copy,FileWarning} from "lucide-react";
import type {TrainingResults} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {destination,useResult,type Change} from "./data";
import {Register} from "./Register";
import {Positions} from "./navigation";

const exercises=[
  ["normalize","Normalize fields","12 records","Trim extra spaces, flatten names and standardize severity."],
  ["deduplicate","Unify duplicates","60 records","Find 12 exact repeats. Keep distinct locations separate."],
  ["partial","Review partial data","12 records","Trace two rejected lines and two repeated reports."],
];

export function Training(){
  const t=useText();
  const [query,go]=useSearchParams();
  const chosen=exercises.find(([id])=>query.get("exercise")===id);
  const [run,restart]=useState(0);
  return <section className="frDesk">
    {!chosen?<section className="rgLab">
      <SectionTitle area="training">{t("Training lab")}</SectionTitle><p>{t("Run the file reader on built-in records. Nothing is added to engagements or reports.")}</p>
      <div>{exercises.map(([id,title,size,summary],i)=>{
        const Glyph=[Layers3,Copy,FileWarning][i];
        return <article key={id}><Glyph aria-hidden="true"/>
        <small>0{i+1} / {t(size)}</small><h2>{t(title)}</h2><p>{t(summary)}</p>
        <button data-exercise={id} onClick={()=>go({exercise:id})}><Play/>{t("Run exercise")}</button>
      </article>;})}</div>
    </section>:<Exercise key={chosen[0]+run} id={chosen[0]} title={chosen[1]} rerun={()=>{go({exercise:chosen[0]},{replace:true});restart(n=>n+1);}}/>}
  </section>;
}

function Exercise({id,title,rerun}:{id:string;title:string;rerun:()=>void}){
  const t=useText();
  const [query,go]=useSearchParams();
  const positions=useRef<Positions>(new Positions());
  const change:Change=(values,replace=false)=>go(destination(query,values),{replace,preventScrollReset:true});
  const {value,failed}=useResult(id,()=>api<TrainingResults>("training/results?exercise="+id));
  const term=(query.get("q")??"").toLowerCase();
  const verdict=query.get("verdict");
  const rows=value?.items.filter(row=>(!verdict||row.verdict===verdict)&&
    [row.title,t(row.title),row.asset_name,row.id].join(" ").toLowerCase().includes(term)).map(row=>({...row,title:t(row.title)}))??[];
  const issues=value?.issues??[];
  return <Register training positions={positions.current} change={change} ready={!!value} failed={failed} rows={rows}
    counts={value&&{rows:value.records.length,unique_findings:value.items.length,confirmed:0,partial:issues.length>0}}
    tools={<><small>{t(title)} {t("· Synthetic")}</small><button onClick={()=>go({})}>{t("Exercises")}</button>
      <button onClick={rerun}><Play/>{t("Run again")}</button></>}
    status={value&&<><span>{value.records.length-value.items.length} {t("duplicates")}</span>
      <span>{issues.length} {t("rejected")} {issues.map(r=>r.locator.replace(/^line /i,t("Line")+" ")+" · "+t(r.code)).join(", ")}</span></>}
    detail={row=>{
      const records=value!.records.filter(r=>r.finding_id===row.id);
      return <><small>{t("Training ·")} {records.length} {t("source records")}</small><h2>{row.title}</h2>
        <p>{t("Within this exercise, identical template IDs and exact reported locations resolve to one finding.")}</p>
        {records.map(record=><section className="rgTrace" key={record.line}>
          <h3>{t("Line")} {record.line} {t("· Original")}</h3><pre dir="ltr">{JSON.stringify(JSON.parse(record.raw),null,2)}</pre>
          <h3>{t("Normalized fields")}</h3><pre dir="ltr">{JSON.stringify(JSON.parse(record.normalized),null,2)}</pre>
        </section>)}</>;
    }}/>;
}
