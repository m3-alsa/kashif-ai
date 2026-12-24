import {useRef,useState,type FormEvent} from "react";
import {Link,useSearchParams} from "react-router";
import {CheckCircle2,Clock3,FileCheck2,ShieldCheck,Users} from "lucide-react";
import type {Account,Cycle,CycleAssignment,Delivery,DeliveryPreview,Edition,Engagement,FollowupNeed,PolicyView,Readiness,Report,Trace} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {useLeaveGuard} from "./ReviewPanel";
import "./handover.css";

type Props={job:Engagement;report:Report;edition:Edition;refresh:()=>void};
export type Send=(route:string,version:number,body:object,notice:string)=>Promise<void>;
type ActionProps={send:Send;busy:boolean;period:string};
const iso=(field:FormDataEntryValue|null)=>new Date(String(field)).toISOString();
const name=(people:Account[],id:string)=>people.find(p=>p.id===id)?.display_name??"Former member";

export function Handover({job,report,edition,refresh}:Props){
  const [params]=useSearchParams();
  const [tick,load]=useState(0),[busy,wait]=useState(false),[dirty,mark]=useState(false);
  const [notice,say]=useState(""),[error,fail]=useState("");
  const key=useRef({signature:"",id:""});
  const period=job.period_id,path="reports/"+report.id,casePath="engagements/"+job.id;
  const stage=params.get("stage")??"receipt";
  const active=job.status==="active";
  useLeaveGuard(busy,dirty);
  const {value,failed}=useResult(String(tick),async signal=>{
    const [preview,receipts,checks,people,policies]=await Promise.all([
      api<DeliveryPreview>(path+"/delivery-preview",{period}),
      all<Delivery>(path+"/deliveries",period,signal),
      api<Readiness>(casePath+"/readiness",{period}),
      all<Account>("accounts",period,signal),
      all<PolicyView>("clients/"+job.client_id+"/deadline-policies",period,signal)
    ]);
    if(preview.report_version_id!==edition.id||preview.sha256!==edition.sha256)throw Error();
    return {preview,receipts,checks,people,policies};
  });
  const send:Send=async(route,version,body,message)=>{
    if(busy)return;
    wait(true);fail("");say("");
    try{
      const signature=JSON.stringify([route,version,body]);
      if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
      await api(route,{period,method:"POST",version,key:key.current.id,body});
      key.current={signature:"",id:""};
      mark(false);say(message);
      if(route.endsWith("/close"))refresh();else load(n=>n+1);
    }catch(e){
      if(e instanceof Fault)key.current={signature:"",id:""};
      fail(e instanceof Fault?"Action blocked. Check the current authorization, dates and revision.":"No confirmation. Check history before retrying.");
    }finally{wait(false);}
  };
  const link=(mode:string)=>{
    const q=new URLSearchParams(params);q.set("stage",mode);
    return "?"+q;
  };
  if(failed)return <p role="alert">Handover data unavailable. <button onClick={refresh}>Reload report</button></p>;
  if(!value)return <p role="status">Verifying edition and permissions…</p>;
  const {preview,receipts,checks,people,policies}=value;
  const received=receipts.some(r=>r.report_version_id===edition.id);
  const assigned=checks.required.length-checks.missing_followups.length;
  const props={send,busy,period};
  return <div className="rvGrid hv">
    <article className="rvCard">
      <h2><FileCheck2/> Handover <small>Edition {edition.revision}</small></h2>
      <div className="rvScroll">
        <nav aria-label="Report handover">
          <Link to={link("receipt")} aria-current={stage==="receipt"?"page":undefined}><ShieldCheck/>Delivery <span>{received?"Received":"Pending"}</span></Link>
          {active&&<Link to={link("assign")} aria-current={stage==="assign"?"page":undefined}><Users/>Follow-up <span>{assigned} / {checks.required.length}</span></Link>}
          {active&&<Link to={link("close")} aria-current={stage==="close"?"page":undefined}><CheckCircle2/>Closure <span>{checks.closure_issues.length?"Blocked":"Ready"}</span></Link>}
        </nav>
        <h3>Receipt history · {receipts.length}</h3>
        {receipts.map(r=><details key={r.id} data-receipt>
          <summary>{r.receipt_ref} · {r.recipient_ref} · {r.report_version_id===edition.id?"Current":"Earlier"}</summary>
          <p>Requested · {stamp(r.requested_at)}<br/>Available · {stamp(r.available_at)}<br/>Received · {stamp(r.received_at)}</p>
          <code>{r.sha256}</code>
        </details>)}
        {!receipts.length&&<p>No receipt recorded.</p>}
        {active&&checks.closure_issues.map(issue=><p className="hvWarning" key={issue.code}>{issue.message}</p>)}
        {!active&&<p>Assessment closed. Archive access is independent of follow-up duties.</p>}
      </div>
      {notice&&<small role="status">{notice}</small>}
      <div className="rvActions"><Link to={"/engagements?case="+job.id}>Authorizations</Link>
        <button disabled={busy} onClick={()=>{if(!dirty||window.confirm("Discard unsaved changes?")){mark(false);refresh();}}}>Refresh</button></div>
    </article>
    <article className="rvCard" onChange={e=>{if((e.target as HTMLElement).closest("form"))mark(true);}}>
      {error&&<p role="alert">{error}</p>}
      {stage==="assign"&&active?<Staff {...props} key={tick} people={people} policies={policies}
        required={checks.required} dirty={dirty} clear={()=>mark(false)}/>:
       stage==="close"&&active?<Closure {...props} checks={checks} path={casePath}/>:
       <Receive {...props} preview={preview} report={report} key={tick} received={received}/>}
    </article>
  </div>;
}

function Receive({preview,report,received,period,send,busy}:ActionProps & {preview:DeliveryPreview;report:Report;received:boolean}){
  const [id,pick]=useState(preview.grants[0]?.id??"");
  const selected=preview.grants.find(g=>g.id===id);
  const path="reports/"+report.id;
  const {value:trace}=useResult(id,async signal=>id?all<Trace>(path+"/trace?"+new URLSearchParams({
    authorization_id:id,version_id:preview.report_version_id}),period,signal):[]);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!selected)return;
    const data=new FormData(e.currentTarget);
    void send(path+"/deliveries",report.version,{
      authorization_id:id,recipient_ref:selected.recipient_ref,sha256:preview.sha256,
      report_version_id:preview.report_version_id,receipt_ref:data.get("receipt"),
      requested_at:iso(data.get("requested")),available_at:iso(data.get("available")),received_at:iso(data.get("received"))
    },"Receipt recorded. Follow-up can be completed separately.");
  }
  return <>
    <h2><ShieldCheck/> Record delivery <small>Local time</small></h2>
    <div className="rvScroll rvEdit">
      <small>SHA-256 · current Word file</small><code>{preview.sha256}</code>
      {!selected?<p>Register a valid delivery authorization covering this engagement and its recipient.</p>:
        <form id="hvReceipt" onSubmit={submit}>
          <label>Authorized recipient<select value={id} onChange={e=>pick(e.target.value)} name="grant">
            {preview.grants.map(g=><option key={g.id} value={g.id}>{g.recipient_ref} · {g.contract_ref} · r{g.revision}</option>)}
          </select></label>
          <small>Expires {stamp(selected.ends_at)} · {trace?.length??"…"} receipt events for this authorization</small>
          <label>Receipt reference<input name="receipt" required maxLength={160} pattern=".*\S.*" placeholder="Signed receipt reference"/></label>
          <div className="hvTimes">{["requested","available","received"].map(t=>
            <label key={t}>{t[0].toUpperCase()+t.slice(1)}<input type="datetime-local" name={t} step="1" required/></label>)}</div>
          <p>Records an existing acknowledgment. No email or file is sent.</p>
        </form>}
    </div>
    <div className="rvActions"><span>{received?"Already received":"Awaiting receipt"}</span>
      <button data-submit-receipt disabled={!selected||busy} className="rvPrimary" form="hvReceipt">{received?"Record another receipt":"Record receipt"}</button></div>
  </>;
}

function Closure({checks,path,busy,send}:ActionProps & {checks:Readiness;path:string}){
  const blocked=!!checks.closure_issues.length;
  return <>
    <h2><CheckCircle2/> Close engagement</h2>
    <div className="rvScroll rvEdit">
      <p>{blocked?"Resolve all items listed under Handover before closing.":"Receipt and follow-up checks passed."}</p>
      <p>Closing ends assessment assignments. The last assigned team keeps read access to the archive. Follow-up continues independently.</p>
      <form id="hvClose" onSubmit={e=>{
        e.preventDefault();
        const reason=new FormData(e.currentTarget).get("reason");
        if(window.confirm("Close this engagement and end assessment work?"))void send(path+"/close",checks.version,{reason},"Closed");
      }}><label>Closure reason<textarea rows={4} required maxLength={4000} name="reason" disabled={blocked}/></label></form>
    </div>
    <div className="rvActions"><button data-close-engagement form="hvClose" className="rvPrimary" disabled={busy||blocked}>Close engagement</button></div>
  </>;
}

function Staff({required,people,policies,period,dirty,clear,...actions}:ActionProps & {
  required:FollowupNeed[];people:Account[];policies:PolicyView[];dirty:boolean;clear:()=>void;
}){
  const [selected,pick]=useState(required.find(r=>!r.owner_assigned||!r.reviewer_assigned)?.finding_id??required[0]?.finding_id);
  const item=required.find(r=>r.finding_id===selected);
  return <>
    <h2><Users/> Follow-up assignments <small>{required.length} confirmed</small></h2>
    <div className="rvScroll rvEdit">
      {item?<><label>Finding<select data-need value={selected} onChange={e=>{
        if(!dirty||window.confirm("Discard unsaved changes?")){clear();pick(e.target.value);}
      }}>{required.map(r=><option key={r.finding_id} value={r.finding_id}>
        {r.owner_assigned&&r.reviewer_assigned?"✓ ":""}{r.title} · {r.severity} · {r.finding_id.slice(0,8)}
      </option>)}</select></label>
        {item.cycle_id?<Assign key={item.cycle_id} id={item.cycle_id} people={people} period={period} {...actions}/>:
          <Start key={item.finding_id} item={item} policies={policies} period={period} {...actions}/>}
      </>:<p>No confirmed finding requires a new assignment.</p>}
    </div>
    <div className="rvActions"><Link to="/followups">All follow-ups</Link><Link to="/knowledge">Deadline policies</Link></div>
  </>;
}

function Start({item,policies,send,busy}:ActionProps & {item:FollowupNeed;policies:PolicyView[]}){
  const policy=policies.filter(p=>Date.parse(p.policy.effective_at)<=Date.parse(item.confirmed_at)).sort((a,b)=>
    Date.parse(b.policy.effective_at)-Date.parse(a.policy.effective_at)||b.revision-a.revision)[0];
  const rule=policy?.policy.rules.find(r=>r.severity===item.severity);
  if(!item.occurrence_id)return <p role="alert">A current, directly cited appearance is required for this finding.</p>;
  return <form onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const due=rule?{policy_id:policy.id}:{due:iso(data.get("due")),manual_reason:data.get("manual_reason")};
    void send("findings/"+item.finding_id+"/followups",item.version,{
      ...due,founding_occurrence_id:item.occurrence_id,scope_key:item.scope_key
    },"Cycle opened. Assign the owner and reviewer.");
  }}>
    <p>Founding appearance · {item.occurrence_id.slice(0,8)} · {item.severity} · Confirmed {stamp(item.confirmed_at)}</p>
    {rule?<p>Policy r{policy.revision} · {rule.days} {policy.policy.calendar.replace("_"," ")} · {policy.policy.zone}</p>:<>
      <label>Due date · local time<input type="datetime-local" required name="due"/></label>
      <label>Reason for manual deadline<input name="manual_reason" required maxLength={4000}/></label>
    </>}
    <button className="rvPrimary" data-open-cycle disabled={busy}><Clock3/>Start follow-up</button>
  </form>;
}

export function Assign({id,people,period,send,busy}:ActionProps & {id:string;people:Account[]}){
  const {value,failed}=useResult(id,async signal=>{
    const [cycle,history]=await Promise.all([api<Cycle>("followups/"+id,{period}),
      all<CycleAssignment>("followups/"+id+"/assignments",period,signal)]);
    return {cycle,history};
  });
  if(failed)return <p role="alert">Cannot verify assignment periods.</p>;
  if(!value)return <p>Checking assignments…</p>;
  const {cycle,history}=value;
  const member=(role:string)=>history.find(r=>!r.ends_at&&r.role===role);
  const [owner,reviewer]=[member("owner"),member("reviewer")];
  return <>
    <p>Cycle {cycle.number} · Due {stamp(cycle.current_due)}</p>
    <p>Owner · {owner?name(people,owner.account_id):"Not assigned"}<br/>Reviewer · {reviewer?name(people,reviewer.account_id):"Not assigned"}</p>
    {cycle.state!=="closed"&&<form onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const [role,account_id]=String(data.get("member")).split(":");
      void send("followups/"+id+"/assignments",cycle.version,{
        role,account_id,permissions:[role==="owner"?"submit":"verify"],reason:data.get("reason")
      },"Assignment saved. The original due date is unchanged.");
    }}>
      <label>Assign or replace<select required name="member" defaultValue="">
        <option value="" disabled>Choose a person and role</option>
        {["owner","reviewer"].map(role=><optgroup key={role} label={role==="owner"?"Owner · submit proof":"Reviewer · verify proof"}>
          {people.filter(p=>p.is_active&&p.role===(role==="owner"?"analyst":"reviewer")&&
            p.id!==member(role)?.account_id).map(p=>
            <option key={p.id} value={role+":"+p.id}>{role} · {p.display_name} ({p.login})</option>)}
        </optgroup>)}
      </select></label>
      <label>Assignment reason<input required name="reason" maxLength={4000}/></label>
      <button data-assign-cycle className="rvPrimary" disabled={busy}>Save assignment</button>
    </form>}
    <details><summary>Assignment history · {history.length}</summary>
      {history.map(r=><p key={r.id}>{name(people,r.account_id)} · {r.role}<br/>{stamp(r.starts_at)} → {r.ends_at?stamp(r.ends_at):"Current"}</p>)}
    </details>
  </>;
}
