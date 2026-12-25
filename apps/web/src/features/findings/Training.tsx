import {useRef,useState} from "react";
import {useSearchParams} from "react-router";
import {Play,FlaskConical} from "lucide-react";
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
  const [query,go]=useSearchParams();
  const chosen=exercises.find(([id])=>query.get("exercise")===id);
  const [run,restart]=useState(0);
  return <section className="frDesk">
    {!chosen?<section className="rgLab">
      <FlaskConical/><h1>Training lab</h1><p>Run the file reader on built-in records. Nothing is added to engagements or reports.</p>
      <div>{exercises.map(([id,title,size,summary],i)=><article key={id}>
        <small>0{i+1} / {size}</small><h2>{title}</h2><p>{summary}</p>
        <button data-exercise={id} onClick={()=>go({exercise:id})}><Play/>Run exercise</button>
      </article>)}</div>
    </section>:<Exercise key={chosen[0]+run} id={chosen[0]} title={chosen[1]} rerun={()=>{go({exercise:chosen[0]},{replace:true});restart(n=>n+1);}}/>}
  </section>;
}

function Exercise({id,title,rerun}:{id:string;title:string;rerun:()=>void}){
  const [query,go]=useSearchParams();
  const positions=useRef<Positions>(new Positions());
  const change:Change=(values,replace=false)=>go(destination(query,values),{replace,preventScrollReset:true});
  const {value,failed}=useResult(id,()=>api<TrainingResults>("training/results?exercise="+id));
  const term=(query.get("q")??"").toLowerCase();
  const verdict=query.get("verdict");
  const rows=value?.items.filter(row=>(!verdict||row.verdict===verdict)&&
    [row.title,row.asset_name,row.id].join(" ").toLowerCase().includes(term))??[];
  const issues=value?.issues??[];
  return <Register training positions={positions.current} change={change} ready={!!value} failed={failed} rows={rows}
    counts={value&&{rows:value.records.length,unique_findings:value.items.length,confirmed:0,partial:issues.length>0}}
    tools={<><small>{title} · Synthetic</small><button onClick={()=>go({})}>Exercises</button>
      <button onClick={rerun}><Play/>Run again</button></>}
    status={value&&<><span>{value.records.length-value.items.length} duplicates</span>
      <span>{issues.length} rejected {issues.map(r=>r.locator+" · "+r.code).join(", ")}</span></>}
    detail={row=>{
      const records=value!.records.filter(r=>r.finding_id===row.id);
      return <><small>Training · {records.length} source records</small><h2>{row.title}</h2>
        <p>Within this exercise, identical template IDs and exact reported locations resolve to one finding.</p>
        {records.map(record=><section className="rgTrace" key={record.line}>
          <h3>Line {record.line} · Original</h3><pre>{JSON.stringify(JSON.parse(record.raw),null,2)}</pre>
          <h3>Normalized fields</h3><pre>{JSON.stringify(JSON.parse(record.normalized),null,2)}</pre>
        </section>)}</>;
    }}/>;
}
