import {useText} from "../../locale";
import {GitBranch,LockKeyhole,RotateCcw,SlidersHorizontal} from "lucide-react";
import type {Row,TaskInput} from "../../../../../docs/api/contracts";
import {label,sources,readerSources,type Source} from "../readers/library";
import {dependents,inputMode,samples,type Mode,type CaseData} from "./data";
import {EvidenceInput,type EvidenceActions} from "./EvidenceInput";

type Props=EvidenceActions&{data:CaseData;row:Row;value:TaskInput;change:(patch:Partial<TaskInput>)=>void;
  locked:boolean;mode:Mode;switchSource:(source:Source)=>void;blocker?:string};

export function RowPanel({data,row,value,change,locked,mode,switchSource,blocker,...actions}:Props){
  const t=useText();
  const {pins}=data;
  const {rows,dependencies}=value;
  const id=row.row_id;
  const source=row.source as Source|undefined;
  const pin=pins.find(p=>p.profile.id===row.profile_version_id);
  const profile=pin?.profile;
  const choices=pins.filter(p=>p.reader.source===source&&(p.available||p===pin));
  const selected=data.files.find(f=>f.id===row.inputs?.[0]?.receipt_id);
  const forbidden=dependents(id,dependencies);
  const update=(patch:Partial<Row>)=>change({rows:rows.map(r=>r.row_id===id?{...r,...patch}:r)});
  const attach=(ref?:string)=>update({inputs:ref?[{role:"primary",receipt_id:ref}]:[]});
  function option(key:string,next:string,initial:string){
    const overrides=(row.overrides??[]).filter(o=>o.key!==key);
    if(next!==initial)overrides.push({key,value:next});
    update({overrides});
  }
  return <section className="box cPanel">
    <div className="cBar"><h2><SlidersHorizontal/>{t("Operation")} {rows.indexOf(row)+1}</h2>
      <small className="stepPosition" dir="ltr">{rows.indexOf(row)+1} / {rows.length}</small>
      {profile&&<small>{profile.format.toUpperCase()} · {profile.reader_release}</small>}</div>
    <div className="cPair">
      <label>{t("Source")}<select name="source" disabled={locked} value={source??""}
        onChange={e=>switchSource(e.target.value as Source)}>
        {!source&&<option value="">{t("Select a source")}</option>}
        {readerSources.filter(key=>mode==="evidence"||key in samples||key===source).map(key=>
          <option key={key} value={key}>{key==="csv"?"CSV":key in samples?sources[key].name:
            t("Mapped findings")+" · "+sources[key].format}</option>)}</select></label>
      <label>{t("Reader revision")}<select name="reader" disabled={locked||!source} value={row.profile_version_id??""}
        onChange={e=>update({profile_version_id:e.target.value||undefined,overrides:[]})}>
        <option value="">{t("Select a revision")}</option>
        {choices.map(p=><option key={p.profile.id} value={p.profile.id} disabled={!p.available}>
          {p.reader.name} {t("· r")}{p.profile.revision}{!p.available?t("(unavailable)"):""}</option>)}
      </select></label>
    </div>
    {source&&!choices.some(p=>p.available)&&<p className="cWarn">{t("No active publication for")} {sources[source].name}{t(". A manager can publish one in File readers.")}</p>}
    {pin&&!pin.available&&<p className="cWarn">{t("Review this revision. Selecting a replacement resets its overrides.")}</p>}
    {blocker&&<p className="cWarn" role="alert" data-row-blocker>{t("Last review ·")} {blocker} {t("Recheck rows after resolving.")}</p>}
    {inputMode(row)&&inputMode(row)!==mode&&<div role="alert">{t("This")} {inputMode(row)==="training"?t("training sample"):t("receipt")} {t("cannot be used in this mode.")}
      {!locked&&<button type="button" onClick={()=>attach()}>{t("Clear incompatible input")}</button>}</div>}
    {(source==="nmap"||source==="nuclei")&&mode==="training"&&<label>{t("Training sample")}<select name="sample" disabled={locked} value={row.inputs?.[0]?.receipt_id??""}
      onChange={e=>attach(e.target.value)}>
      <option value="">{t("Choose a synthetic sample")}</option>
      <option data-sample="" value={samples[source].id}>{samples[source].name} {t("· Synthetic")}</option>
    </select></label>}
    {source&&mode==="evidence"&&<EvidenceInput key={source} {...actions} job={data.job} source={source}
      file={selected} locked={locked} attach={attach}/>}
    {profile&&<div className="cSettings">
      <div className="cBar"><strong>{t("Reading options")}</strong>
        <button type="button" disabled={locked||!row.overrides?.length||!pin?.available} onClick={()=>update({overrides:[]})}>
          <RotateCcw/> {t("Reset to published")}</button></div>
      {profile.input_spec.options.map(rule=>{
        const initial=profile.defaults.find(o=>o.key===rule.key)!.value;
        const current=row.overrides?.find(o=>o.key===rule.key)?.value??initial;
        const fixed=!profile.allowed_changes.includes(rule.key);
        return <label key={rule.key} className="cRule"><span>{fixed&&<LockKeyhole/>} {t(label(rule.key))}
          {initial!==current&&<small>{t("Published ·")} {t(label(initial))}</small>}</span>
          <select name={rule.key} disabled={locked||fixed||!pin?.available} value={current}
            onChange={e=>option(rule.key,e.target.value,initial)}>
            {(rule.kind==="boolean"?["true","false"]:rule.choices).map(v=><option key={v} value={v}>{t(label(v))}</option>)}
          </select></label>;
      })}
    </div>}
    <div className="cDeps"><h2><GitBranch/>{t("Wait for completion")}</h2>
      <p>{rows.length===1?t("Add another operation to set a dependency."):t("Leave unchecked for independent work. Circular links are disabled.")}</p>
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
          #{index+1} · {other.source?sources[other.source as Source].name:t("No source")}</label>;
      })}
    </div>
  </section>;
}
