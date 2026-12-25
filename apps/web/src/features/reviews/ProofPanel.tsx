import {useText} from "../../locale";
import {useState} from "react";
import {ClipboardCheck,FileDown,RotateCcw} from "lucide-react";
import type {Cycle,Proof,Session} from "../../../../../docs/api/contracts";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import type {Send} from "./Handover";

type Props={cycle:Cycle;role:Session["user"]["role"];busy:boolean;send:Send};

function Evidence({row}:{row:Proof}){
  const t=useText();
  const [state,set]=useState("");
  async function download(){
    if(!row.source_period||!row.filename||!row.sha256)return;
    set("Verifying…");
    try{
      const response=await fetch("/api/v1/receipts/"+row.receipt_id+"/file",{
        headers:{"X-Period-ID":row.source_period},cache:"no-store",redirect:"error"});
      if(!response.ok)throw Error();
      const blob=await response.blob();
      const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
      if(Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")!==row.sha256)throw Error();
      const link=document.createElement("a");
      link.href=URL.createObjectURL(blob);link.download=row.filename;link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);set("");
    }catch{set("File unavailable. Refresh to check access and integrity.");}
  }
  if(!row.source_period)return <p>{t("Separate assessment access is required for the evidence.")}</p>;
  return <>
    <div className="rvRow"><button type="button" disabled={state==="Verifying…"} onClick={download}>
      <FileDown/>{row.filename}</button><small>{stamp(row.observed_at??null)} · {row.complete?t("Complete coverage"):t("Limited evidence")}</small></div>
    {state&&<small role="status">{t(state)}</small>}
    <code>SHA-256 · {row.sha256}</code>
    <p>{row.comparison}</p>
  </>;
}

function Submit({cycle,send,busy}:Props){
  const t=useText();
  const [id,select]=useState("");
  const sources=cycle.repair_sources??[];
  const source=sources.find(r=>r.receipt_id===id);
  if(!sources.length)return <p>{t("No new evidence available. Add a receipt in a separate active assessment with the same client, coverage and exclusions.")}</p>;
  return <form onSubmit={e=>{
    e.preventDefault();
    if(source)void send("followups/"+cycle.id+"/proofs",cycle.version,{receipt_id:id,
      engagement_id:source.engagement_id,comparison:new FormData(e.currentTarget).get("comparison")},
      "Evidence submitted for independent review.");
  }}>
    <label>{t("Independent assessment · receipt")}<select required name="source" value={id} onChange={e=>select(e.target.value)}>
      <option disabled value="">{t("Choose a repair record")}</option>
      {sources.map(s=><option key={s.receipt_id} value={s.receipt_id}>{s.reference} · #{s.number} · {s.filename}</option>)}
    </select></label>
    {source&&!source.complete&&<small>{t("Limited coverage or observation date. This record cannot close the cycle.")}</small>}
    <label>{t("What changed since the original observation?")}
      <textarea required rows={2} name="comparison" maxLength={4000} placeholder={t("Explain the repair and cite the supporting record.")}/></label>
    <button data-submit-proof className="rvPrimary" disabled={busy||!source}>{t("Submit for review")}</button>
  </form>;
}

function Verify({cycle,send,busy,row}:Props & {row:Proof}){
  const t=useText();
  const [choice,choose]=useState("");
  if(!row.source_period)return null;
  return <form onSubmit={e=>{
    e.preventDefault();
    void send("followups/"+cycle.id+"/verifications",cycle.version,{proof_id:row.id,proof_version:row.version,
      receipt_id:row.receipt_id,outcome:choice,reason:new FormData(e.currentTarget).get("reason")},
      choice==="verified"?"Repair verified. The issued report is unchanged.":"Evidence returned for further work.");
  }}>
    <label>{t("Technical review")}<select required name="outcome" value={choice} onChange={e=>choose(e.target.value)}>
      <option value="" disabled>{t("Choose a decision")}</option>
      <option value="insufficient">{t("Insufficient · request more evidence")}</option>
      <option value="rejected">{t("Reject this evidence")}</option>
      <option value="verified" disabled={!row.complete||!!row.occurrence_id}>{t("Verify repair and close this cycle")}</option>
    </select></label>
    {choice==="verified"&&<label className="fuCheck"><input type="checkbox" required/>{t("I verified the repair from the cited evidence. Absence alone is insufficient.")}</label>}
    <label>{t("Reason")}<textarea required name="reason" rows={1} maxLength={4000}/></label>
    <button className="rvPrimary" data-verify-proof disabled={busy||!choice}><ClipboardCheck/>{t("Record verification")}</button>
  </form>;
}

function Recurrence({cycle,send,busy}:Props){
  const t=useText();
  const [selected,select]=useState("");
  const source=cycle.return_sources?.find(r=>r.occurrence_id===selected);
  if(!cycle.return_sources?.length)return <p>{t("No new matching observations to review.")}</p>;
  return <form onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    void send("followups/"+cycle.id+"/returns",cycle.version,{
      new_occurrence_id:data.get("occurrence"),accepted:data.get("decision")==="yes",reason:data.get("reason")
    },data.get("decision")==="yes"?"New cycle opened. A manager must assign its team.":"Return declined. The cycle remains closed.");
  }}>
    <label>{t("Later matching observation")}<select name="occurrence" required value={selected} onChange={e=>select(e.target.value)}>
      <option value="" disabled>{t("Choose an observation")}</option>
      {cycle.return_sources.map(s=><option key={s.occurrence_id} value={s.occurrence_id}>{s.reference} · {s.batch} · {stamp(s.observed_at)}</option>)}
    </select></label>
    {source&&<a target="_blank" rel="noopener noreferrer" href={"/findings?"+new URLSearchParams({
      case:source.engagement_id,period:source.period_id,finding:source.finding_id,occurrence:source.occurrence_id
    })}>{t("Inspect observation and sources in a new tab ↗")}</a>}
    <label>{t("Return decision")}<select name="decision" required defaultValue="">
      <option value="" disabled>{t("Check identity and evidence before deciding")}</option>
      <option value="no">{t("Decline return")}</option><option value="yes">{t("Confirm return and open a new cycle")}</option>
    </select></label>
    <label>{t("Reason")}<textarea name="reason" required rows={1} maxLength={4000}/></label>
    <button data-return className="rvPrimary" disabled={busy}><RotateCcw/>{t("Record decision")}</button>
  </form>;
}

export function ProofPanel(props:Props){
  const t=useText();
  const {cycle,role}=props;
  const {value,failed}=useResult(cycle.id,signal=>all<Proof>("followups/"+cycle.id+"/proofs",cycle.period_id,signal));
  if(failed)return <p role="alert">{t("Evidence unavailable. Refresh to recheck permissions.")}</p>;
  if(!value)return <p>{t("Checking evidence…")}</p>;
  const pending=value.find(p=>p.outcome==="pending");
  return <>
    <small>{t("Cycle")} {cycle.number} · {t(cycle.state.replaceAll("_"," "))} {t("· Original observation")} {cycle.founding_occurrence_id.slice(0,8)}</small>
    {cycle.state==="closed"&&role==="reviewer"&&<Recurrence {...props}/>}
    {!pending&&cycle.state!=="closed"&&role==="analyst"&&<Submit {...props}/>}
    {!value.length&&role!=="analyst"&&<p>{t("Waiting for a repair record from the assigned analyst.")}</p>}
    {pending&&<><Evidence row={pending}/>{role==="reviewer"&&<Verify {...props} row={pending}/>}</>}
    {value.filter(p=>p.outcome!=="pending").map(row=><details key={row.id} data-verdict={row.outcome}>
      <summary>{t(row.outcome)} · {row.reason}</summary><Evidence row={row}/>
    </details>)}
  </>;
}
