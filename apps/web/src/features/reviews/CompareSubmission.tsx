import {fieldLabel} from "./findingLabels";
import {useText} from "../../locale";
import {useMemo,useState} from "react";
import type {Decision,FrozenItem,SnapshotView,Submission} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {all} from "../assets/data";
import {useResult} from "../findings/data";
import {Feedback} from "./ReviewPanel";

type Props={previous:Submission;period:string;current:SnapshotView;items:FrozenItem[]};

/** A new snapshot assigns new item IDs. Compare only stable occurrences, never titles. */
function changes(previous:FrozenItem[],current:FrozenItem[],t:(text:string)=>string){
  const before=new Map(previous.map(row=>[row.occurrence_id,row]));
  const diff:string[]=[];
  for(const row of current){
    const old=before.get(row.occurrence_id);
    if(!old){diff.push(t("Added")+" · "+row.title);continue;}
    before.delete(row.occurrence_id);
    const from=new Map(old.values.map(v=>[v.key,v.value]));
    const to=new Map(row.values.map(v=>[v.key,v.value]));
    const fields=[...new Set([...from.keys(),...to.keys()])].filter(k=>from.get(k)!==to.get(k));
    if(row.title!==old.title)fields.push("title");
    if(JSON.stringify(old.evidence)!==JSON.stringify(row.evidence))fields.push("citations");
    if(fields.length)diff.push(row.title+" · "+t("Changed")+" "+fields.map(key=>fieldLabel(key,t)).join(", "));
  }
  for(const row of before.values())diff.push(t("Removed")+" · "+row.title);
  return diff;
}

export function CompareSubmission(props:Props){
  const t=useText();
  const [opened,toggle]=useState(false);
  return <details onToggle={e=>toggle(e.currentTarget.open)}>
    <summary data-compare-submission>{t("Compare with version")} {props.previous.number}</summary>
    {opened&&<Difference {...props}/>}
  </details>;
}

function Difference({previous,period,current,items}:Props){
  const t=useText();
  const path="submissions/"+previous.id;
  const {value,failed}=useResult(path+period,async signal=>{
    const [meta,decision,rows]=await Promise.all([
      api<SnapshotView>(path,{period}),api<Decision>(path+"/decision",{period}),
      all<FrozenItem>(path+"/items",period,signal)
    ]);
    return {meta,decision,rows};
  });
  const diff=useMemo(()=>value?changes(value.rows,items,t):[],[value,items,t]);
  if(failed)return <p role="alert">{t("Could not retrieve the preceding version.")}</p>;
  if(!value)return <p role="status">{t("Comparing versions…")}</p>;
  const {meta,decision,rows}=value;
  return <div data-changes>
    <Feedback items={rows} decision={decision}/>
    {current.summary===meta.summary?<p>{t("Summary unchanged")}</p>:<><b>{t("Previous summary")}</b><p dir="auto">{meta.summary}</p></>}
    {JSON.stringify(current.gaps)===JSON.stringify(meta.gaps)?<p>{t("Coverage gaps unchanged")}</p>:
      <><b>{t("Previous gaps")}</b><p>{meta.gaps.join("\n")||t("None recorded")}</p></>}
    {diff.length?diff.map((text,i)=><p key={i}>{text}</p>):<p>{t("No changes to frozen findings or citations.")}</p>}
  </div>;
}
