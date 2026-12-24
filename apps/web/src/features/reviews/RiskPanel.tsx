import {useState} from "react";
import {CalendarClock, History, ShieldCheck, Timer} from "lucide-react";
import type {Cycle,CycleEvent,Risk,Session} from "../../../../../docs/api/contracts";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import type {Send} from "./Handover";

type Props={cycle:Cycle;role:Session["user"]["role"];busy:boolean;send:Send};
const iso=(value:FormDataEntryValue|null)=>new Date(String(value)).toISOString();
const reason=<label>Reason<textarea name="reason" required maxLength={4000} rows={1}/></label>;
const labels:Record<string,string>={submitProof:"Repair submitted",verifyProof:"Verification recorded",confirmReturn:"Return decision",assignCycle:"Responsibility assigned",reviseDue:"Deadline changed",
  requestRisk:"Exception requested",decideRisk:"Decision recorded",revokeRisk:"Acceptance revoked"};

export function Timeline({cycle}:{cycle:Cycle}){
  const {value,failed}=useResult(cycle.id,signal=>all<CycleEvent>("followups/"+cycle.id+"/history",cycle.period_id,signal));
  if(failed)return <p role="alert">Unable to load cycle history.</p>;
  if(!value)return <p>Loading history…</p>;
  return <>{value.map((item,i)=><div key={i} className="fuEntry">
    <strong><History/>{labels[item.action??""]??item.kind}</strong>
    <small>{item.actor_name&&item.actor_name+" · "}{stamp(item.occurred_at)} · {item.reference_id.slice(0,8)}</small>
    {item.previous_due&&item.revised_due&&<p>{stamp(item.previous_due)} → {stamp(item.revised_due)}<br/>{item.reason}</p>}
  </div>)}{!value.length&&<p>No actions recorded.</p>}</>;
}

export function Deadline({cycle,role,busy,send}:Props){
  const late=cycle.state!=="closed"&&Date.parse(cycle.current_due)<Date.now();
  return <>
    <div className="fuDates">
      <div><small>Original deadline</small>{stamp(cycle.original_due)}</div>
      <div data-late={late}><small>Current deadline{late?" · Overdue":""}</small>{stamp(cycle.current_due)}</div>
    </div>
    <p>Accepting risk does not pause the deadline or close this cycle.</p>
    {role==="manager"&&cycle.state!=="closed"&&<form onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      void send("followups/"+cycle.id+"/due-changes",cycle.version,
        {revised_due:iso(data.get("due")),reason:data.get("reason")},"Deadline updated. See History for the previous date.");
    }}>
      <label>Revised deadline · local time<input name="due" type="datetime-local" required/></label>
      {reason}
      <button disabled={busy} className="rvPrimary" data-revise-due><CalendarClock/>Save deadline</button>
    </form>}
  </>;
}

function Ruling({cycle,busy,send,row}:Props & {row:Risk}){
  const [choice,choose]=useState("");
  const revoke=row.state==="accepted"&&row.effective!=="expired";
  if(!revoke&&(row.state!=="pending"||cycle.state==="closed"))return null;
  const eligible=cycle.risk_grants?.filter(g=>choice!=="accepted"||Date.parse(g.ends_at)>=Date.parse(row.ends_at));
  return <form className="fuRuling" onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    void send("risks/"+row.id+(revoke?"/revoke":"/decision"),row.version,Object.fromEntries(data),
      revoke?"Acceptance revoked.":"Decision recorded.");
  }}>
    {!revoke&&<>
      <label>Decision<select name="state" required value={choice} onChange={e=>choose(e.target.value)}>
        <option value="" disabled>Choose a decision</option>
        <option value="accepted" disabled={Date.parse(row.starts_at)<=Date.now()}>Accept for this period</option>
        <option value="rejected">Reject</option>
      </select></label>
      <label>Client authorization<select name="authorization_id" key={choice} defaultValue="" required>
        <option value="" disabled>{eligible?.length?"Select a risk grant":"No matching grant · check client authorizations"}</option>
        {eligible?.map(g=><option key={g.id} value={g.id}>{g.contract_ref} · until {stamp(g.ends_at)}</option>)}
      </select></label>
      {choice==="accepted"&&<>
        <label>Evidence of approval<select name="proof_ref" required defaultValue="">
          <option disabled value="">Choose the signed record</option>
          {cycle.proofs?.map(p=><option key={p.id} value={p.id}>#{p.number} · {p.original_name}</option>)}
        </select></label>
        <label className="fuCheck"><input type="checkbox" required/>I verified client approval for this scope and period.</label>
      </>}
    </>}
    {reason}
    <button disabled={busy} data-decision className="rvPrimary">{revoke?"Revoke acceptance":"Record decision"}</button>
  </form>;
}

export function RiskPanel(props:Props){
  const {cycle,role,busy,send}=props;
  const path="followups/"+cycle.id+"/risks";
  const {value,failed}=useResult(cycle.id,signal=>all<Risk>(path,cycle.period_id,signal));
  if(failed)return <p role="alert">Cannot verify exceptions. Refresh your permissions.</p>;
  if(!value)return <p>Checking decisions…</p>;
  return <>
    {role==="analyst"&&cycle.state!=="closed"&&<details open={!value.length}>
      <summary>Request a time-limited exception</summary>
      <form onSubmit={e=>{
        e.preventDefault();
        const data=new FormData(e.currentTarget);
        void send(path,cycle.version,{starts_at:iso(data.get("start")),ends_at:iso(data.get("end")),
          reason:data.get("reason")},"Request recorded. A manager must decide before the start time.");
      }}>
        <div className="fuDates">
          <label>Starts · local time<input name="start" type="datetime-local" required/></label>
          <label>Ends · local time<input name="end" type="datetime-local" required/></label>
        </div>
        {reason}<button disabled={busy} className="rvPrimary" data-request-risk><Timer/>Request decision</button>
      </form>
    </details>}
    {!value.length&&<p>No exceptions on this cycle.</p>}
    {value.map(row=><details key={row.id} data-risk={row.effective} open={value.length===1}>
      <summary><ShieldCheck/> {row.effective??row.state} · {stamp(row.starts_at)} → {stamp(row.ends_at)}</summary>
      <p>{row.reason}</p>
      <small>Reference · {row.id.slice(0,8)}</small>
      {row.decision_reason&&<p>Decision · {row.decision_reason}</p>}
      {row.revoke_reason&&<p>Revocation · {row.revoke_reason}</p>}
      {role==="manager"&&<Ruling {...props} row={row}/>}
    </details>)}
  </>;
}
