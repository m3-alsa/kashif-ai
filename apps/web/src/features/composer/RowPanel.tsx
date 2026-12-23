import {GitBranch,LockKeyhole,RotateCcw,SlidersHorizontal} from "lucide-react";
import type {Row,TaskInput} from "../../../../../docs/api/contracts";
import {label,sources,type Source} from "../readers/library";
import {Link} from "react-router";
import {dependents,samples,type Pin,type CaseData} from "./data";

type Props={data:CaseData;row:Row;value:TaskInput;change:(patch:Partial<TaskInput>)=>void;locked:boolean;pins:Pin[]};

export function RowPanel({data,row,value,change,locked,pins}:Props){
  const {rows,dependencies}=value;
  const id=row.row_id;
  const source=row.source as Source|undefined;
  const pin=pins.find(p=>p.profile.id===row.profile_version_id);
  const profile=pin?.profile;
  const choices=pins.filter(p=>p.reader.source===source&&(p.available||p===pin));
  const files=data.files.filter(f=>f.media_type===(source==="nmap"?"application/xml":"application/x-ndjson"));
  const selected=files.find(f=>f.id===row.inputs?.[0]?.receipt_id);
  const link="/files?case="+data.job.id+"&period="+data.job.period_id;
  const forbidden=dependents(id,dependencies);
  const update=(patch:Partial<Row>)=>change({rows:rows.map(r=>r.row_id===id?{...r,...patch}:r)});
  function option(key:string,next:string,initial:string){
    const overrides=(row.overrides??[]).filter(o=>o.key!==key);
    if(next!==initial)overrides.push({key,value:next});
    update({overrides});
  }
  return <section className="box cPanel">
    <div className="cBar"><h2><SlidersHorizontal/>Operation {rows.indexOf(row)+1}</h2>
      {profile&&<small>{profile.format.toUpperCase()} · {profile.reader_release}</small>}</div>
    <div className="cPair">
      <label>Source<select name="source" disabled={locked} value={source??""}
        onChange={e=>update({source:e.target.value,profile_version_id:undefined,overrides:[],inputs:[]})}>
        {!source&&<option value="">Select a source</option>}
        <option value="nmap">Nmap</option><option value="nuclei">Nuclei</option></select></label>
      <label>Reader revision<select name="reader" disabled={locked||!source} value={row.profile_version_id??""}
        onChange={e=>update({profile_version_id:e.target.value||undefined,overrides:[]})}>
        <option value="">Select a revision</option>
        {choices.map(p=><option key={p.profile.id} value={p.profile.id} disabled={!p.available}>
          {p.reader.name} · r{p.profile.revision}{!p.available?" (unavailable)":""}</option>)}
      </select></label>
    </div>
    {source&&!choices.some(p=>p.available)&&<p className="cWarn">No active publication for {sources[source].name}. A manager can publish one in Tool integrations.</p>}
    {pin&&!pin.available&&<p className="cWarn">Review this revision. Selecting a replacement resets its overrides.</p>}
    {source&&<label>Primary input<select name="sample" disabled={locked} value={row.inputs?.[0]?.receipt_id??""}
      onChange={e=>update({inputs:e.target.value?[{role:"primary",receipt_id:e.target.value}]:[]})}>
      <option value="">Choose a saved receipt</option>
      {files.length>0&&<optgroup label="Saved evidence">{files.map(f=><option key={f.id} value={f.id}>
        {f.batch.reference} · #{f.number} · {f.original_name} · {f.sha256.slice(0,8)}</option>)}</optgroup>}
      <optgroup label="Training only"><option data-sample="" value={samples[source].id}>{samples[source].name} · Synthetic</option></optgroup>
    </select></label>}
    {source&&<div className="evSource">
      {selected?<><strong>{selected.original_name} · {selected.size_bytes.toLocaleString()} bytes</strong>
        <span>Coverage · {selected.batch.completeness} · Observed {selected.batch.observed_at?new Date(selected.batch.observed_at).toLocaleString("en-GB"):"unknown"}</span>
        <span>Received {new Date(selected.received_at).toLocaleString("en-GB")} · SHA-256 {selected.sha256.slice(0,12)}…</span>
        <Link to={link+"&batch="+selected.batch_id+"&receipt="+selected.id}>Inspect receipt and working copy</Link></>:
        <><span>{files.length?"Link a verified working copy before confirmation.":"No matching receipts in this engagement."}</span>
          <Link to={link}>Manage evidence files</Link></>}
    </div>}
    {profile&&<div className="cSettings">
      <div className="cBar"><strong>Reading options</strong>
        <button type="button" disabled={locked||!row.overrides?.length||!pin?.available} onClick={()=>update({overrides:[]})}>
          <RotateCcw/> Reset to published</button></div>
      {profile.input_spec.options.map(rule=>{
        const initial=profile.defaults.find(o=>o.key===rule.key)!.value;
        const current=row.overrides?.find(o=>o.key===rule.key)?.value??initial;
        const fixed=!profile.allowed_changes.includes(rule.key);
        return <label key={rule.key} className="cRule"><span>{fixed&&<LockKeyhole/>} {label(rule.key)}
          {initial!==current&&<small>Published · {label(initial)}</small>}</span>
          <select name={rule.key} disabled={locked||fixed||!pin?.available} value={current}
            onChange={e=>option(rule.key,e.target.value,initial)}>
            {(rule.kind==="boolean"?["true","false"]:rule.choices).map(v=><option key={v} value={v}>{label(v)}</option>)}
          </select></label>;
      })}
    </div>}
    <div className="cDeps"><h2><GitBranch/>Wait for completion</h2>
      <p>{rows.length===1?"Add another operation to set a dependency.":"Leave unchecked for independent work. Circular links are disabled."}</p>
      {rows.map((other,index)=>{
        if(other===row)return null;
        const provider=other.row_id;
        const linked=dependencies.some(edge=>edge.consumer===id&&edge.provider===provider);
        return <label key={provider} className="activeField">
          <input type="checkbox" name={"after-"+(index+1)} checked={linked}
            disabled={locked||forbidden.has(provider)||(!linked&&dependencies.length>=500)}
            onChange={e=>change({dependencies:e.target.checked?
              [...dependencies,{consumer:id,provider,required_output_role:"@complete"}]:
              dependencies.filter(edge=>edge.consumer!==id||edge.provider!==provider)})}/>
          #{index+1} · {other.source?sources[other.source as Source].name:"No source"}</label>;
      })}
    </div>
  </section>;
}
