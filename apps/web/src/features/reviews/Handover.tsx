import {useText} from "../../locale";
import {useRef,useState,type FormEvent} from "react";
import {Link,useSearchParams} from "react-router";
import {CheckCircle2,Clock3,FileCheck2,ShieldCheck,Users} from "lucide-react";
import type {Account,Cycle,CycleAssignment,Delivery,DeliveryPreview,Edition,Engagement,FollowupNeed,PolicyView,Readiness,Report,Trace} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {useLeaveGuard} from "./ReviewPanel";
import {usePdf,PdfStatus} from "./PdfFile";
import "./handover.css";

type Props={job:Engagement;report:Report;edition:Edition;refresh:()=>void};
export type Send=(route:string,version:number,body:object,notice:string)=>Promise<void>;
type ActionProps={send:Send;busy:boolean;period:string};
const iso=(field:FormDataEntryValue|null)=>new Date(String(field)).toISOString();


export function Handover({job,report,edition,refresh}:Props){
  const t=useText();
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
  if(failed)return <p role="alert">{t("Handover data unavailable.")} <button onClick={refresh}>{t("Reload report")}</button></p>;
  if(!value)return <p role="status">{t("Verifying edition and permissions…")}</p>;
  const {preview,receipts,checks,people,policies}=value;
  const received=receipts.some(r=>r.report_version_id===edition.id);
  const assigned=checks.required.length-checks.missing_followups.length;
  const props={send,busy,period};
  return <div className="rvGrid hv">
    <article className="rvCard">
      <h2><FileCheck2/> {t("Handover")} <small>{t("Edition")} {edition.revision}</small></h2>
      <div className="rvScroll">
        <nav aria-label={t("Report handover")}>
          <Link to={link("receipt")} aria-current={stage==="receipt"?"page":undefined}><ShieldCheck/>{t("Delivery")} <span>{received?t("Received"):t("Pending")}</span></Link>
          {active&&<Link to={link("assign")} aria-current={stage==="assign"?"page":undefined}><Users/>{t("Follow-up")} <span dir="ltr">{assigned} / {checks.required.length}</span></Link>}
          {active&&<Link to={link("close")} aria-current={stage==="close"?"page":undefined}><CheckCircle2/>{t("Closure")} <span>{checks.closure_issues.length?t("Blocked"):t("Ready")}</span></Link>}
        </nav>
        <h3>{t("Receipt history ·")} {receipts.length}</h3>
        {receipts.map(r=><details key={r.id} data-receipt>
          <summary>{r.receipt_ref} · {r.recipient_ref} · {r.report_version_id===edition.id?t("Current"):t("Earlier")}</summary>
          <p>{t("Requested ·")} {stamp(r.requested_at)}<br/>{t("Available ·")} {stamp(r.available_at)}<br/>{t("Received ·")} {stamp(r.received_at)}</p>
          <code>{r.sha256}</code>
          {r.pdf_sha256&&<><small>{t("PDF fingerprint")}</small><code dir="ltr" data-pdf-digest="">{r.pdf_sha256}</code></>}
        </details>)}
        {!receipts.length&&<p>{t("No receipt recorded.")}</p>}
        {active&&checks.closure_issues.map(issue=><p className="hvWarning" key={issue.code}>{t(issue.message)}</p>)}
        {!active&&<p>{t("Assessment closed. Archive access is independent of follow-up duties.")}</p>}
      </div>
      {notice&&<small role="status">{t(notice)}</small>}
      <div className="rvActions"><Link to={"/engagements?case="+job.id}>{t("Authorizations")}</Link>
        <button disabled={busy} onClick={()=>{if(!dirty||window.confirm(t("Discard unsaved changes?"))){mark(false);refresh();}}}>{t("Refresh")}</button></div>
    </article>
    <article className="rvCard" onChange={e=>{if((e.target as HTMLElement).closest("form"))mark(true);}}>
      {error&&<p role="alert">{t(error)}</p>}
      {stage==="assign"&&active?<Staff {...props} key={tick} people={people} policies={policies}
        required={checks.required} dirty={dirty} clear={()=>mark(false)}/>:
       stage==="close"&&active?<Closure {...props} checks={checks} path={casePath}/>:
       <Receive {...props} preview={preview} report={report} key={tick} received={received}/>}
    </article>
  </div>;
}

function Receive({preview,report,received,period,send,busy}:ActionProps & {preview:DeliveryPreview;report:Report;received:boolean}){
  const t=useText();
  const [id,pick]=useState(preview.grants[0]?.id??"");
  const selected=preview.grants.find(g=>g.id===id);
  const path="reports/"+report.id;
  const pdf=usePdf(path,period,preview.report_version_id,preview.sha256);
  const [includePdf,include]=useState(false);
  const blocked=busy||!selected||(includePdf&&!pdf.digest);
  const {value:trace}=useResult(id,async signal=>id?all<Trace>(path+"/trace?"+new URLSearchParams({
    authorization_id:id,version_id:preview.report_version_id}),period,signal):[]);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!selected||blocked)return;
    const data=new FormData(e.currentTarget);
    void send(path+"/deliveries",report.version,{
      authorization_id:id,recipient_ref:selected.recipient_ref,sha256:preview.sha256,
      ...(includePdf?{pdf_sha256:pdf.digest}:{}),
      report_version_id:preview.report_version_id,receipt_ref:data.get("receipt"),
      requested_at:iso(data.get("requested")),available_at:iso(data.get("available")),received_at:iso(data.get("received"))
    },"Receipt recorded. Follow-up can be completed separately.");
  }
  return <>
    <h2><ShieldCheck/> {t("Record delivery")} <small>{t("Local time")}</small></h2>
    <div className="rvScroll rvEdit">
      <small>{t("SHA-256 · current Word file")}</small><code>{preview.sha256}</code>
      {!selected?<p>{t("Register a valid delivery authorization covering this engagement and its recipient.")}</p>:
        <form id="hvReceipt" onSubmit={submit}>
          <label>{t("Authorized recipient")}<select value={id} onChange={e=>pick(e.target.value)} name="grant">
            {preview.grants.map(g=><option key={g.id} value={g.id}>{g.recipient_ref} · {g.contract_ref} {t("· r")}{g.revision}</option>)}
          </select></label>
          <small>{t("Expires")} {stamp(selected.ends_at)} · {trace?.length??"…"} {t("receipt events for this authorization")}</small>
          <label className="pdfChoice"><input type="checkbox" data-include-pdf="" checked={includePdf} disabled={busy||pdf.busy}
            onChange={e=>{include(e.target.checked);if(e.target.checked)void pdf.verify();}}/>
            {t("Verify and include the PDF fingerprint in this receipt")}</label>
          {includePdf&&<><PdfStatus {...pdf}/>{pdf.digest&&<code data-receipt-pdf="" dir="ltr">{pdf.digest}</code>}</>}
          <label>{t("Receipt reference")}<input name="receipt" required maxLength={160} pattern=".*\S.*" placeholder={t("Signed receipt reference")}/></label>
          <div className="hvTimes">{["requested","available","received"].map(field=>
            <label key={field}>{t(field[0].toUpperCase()+field.slice(1))}<input type="datetime-local" name={field} step="1" required/></label>)}</div>
          <p>{t("Records an existing acknowledgment. No email or file is sent.")}</p>
        </form>}
    </div>
    <div className="rvActions"><span>{received?t("Already received"):t("Awaiting receipt")}</span>
      <button data-submit-receipt disabled={blocked} className="rvPrimary" form="hvReceipt">{received?t("Record another receipt"):t("Record receipt")}</button></div>
  </>;
}

function Closure({checks,path,busy,send}:ActionProps & {checks:Readiness;path:string}){
  const t=useText();
  const blocked=!!checks.closure_issues.length;
  return <>
    <h2><CheckCircle2/> {t("Close engagement")}</h2>
    <div className="rvScroll rvEdit">
      <p>{blocked?t("Resolve all items listed under Handover before closing."):t("Receipt and follow-up checks passed.")}</p>
      <p>{t("Closing ends assessment assignments. The last assigned team keeps read access to the archive. Follow-up continues independently.")}</p>
      <form id="hvClose" onSubmit={e=>{
        e.preventDefault();
        const reason=new FormData(e.currentTarget).get("reason");
        if(window.confirm(t("Close this engagement and end assessment work?")))void send(path+"/close",checks.version,{reason},"Closed");
      }}><label>{t("Closure reason")}<textarea rows={4} required maxLength={4000} name="reason" disabled={blocked}/></label></form>
    </div>
    <div className="rvActions"><button data-close-engagement form="hvClose" className="rvPrimary" disabled={busy||blocked}>{t("Close engagement")}</button></div>
  </>;
}

function Staff({required,people,policies,period,dirty,clear,...actions}:ActionProps & {
  required:FollowupNeed[];people:Account[];policies:PolicyView[];dirty:boolean;clear:()=>void;
}){
  const t=useText();
  const [selected,pick]=useState(required.find(r=>!r.owner_assigned||!r.reviewer_assigned)?.finding_id??required[0]?.finding_id);
  const item=required.find(r=>r.finding_id===selected);
  return <>
    <h2><Users/> {t("Follow-up assignments")} <small>{required.length} {t("confirmed")}</small></h2>
    <div className="rvScroll rvEdit">
      {item?<><label>{t("Finding")}<select data-need value={selected} onChange={e=>{
        if(!dirty||window.confirm(t("Discard unsaved changes?"))){clear();pick(e.target.value);}
      }}>{required.map(r=><option key={r.finding_id} value={r.finding_id}>
        {r.owner_assigned&&r.reviewer_assigned?"✓ ":""}{r.title} · {t(r.severity)} · {r.finding_id.slice(0,8)}
      </option>)}</select></label>
        {item.cycle_id?<Assign key={item.cycle_id} id={item.cycle_id} people={people} period={period} {...actions}/>:
          <Start key={item.finding_id} item={item} policies={policies} period={period} {...actions}/>}
      </>:<p>{t("No confirmed finding requires a new assignment.")}</p>}
    </div>
    <div className="rvActions"><Link to="/followups">{t("All follow-ups")}</Link><Link to="/knowledge">{t("Deadline policies")}</Link></div>
  </>;
}

function Start({item,policies,send,busy}:ActionProps & {item:FollowupNeed;policies:PolicyView[]}){
  const t=useText();
  const policy=policies.filter(p=>Date.parse(p.policy.effective_at)<=Date.parse(item.confirmed_at)).sort((a,b)=>
    Date.parse(b.policy.effective_at)-Date.parse(a.policy.effective_at)||b.revision-a.revision)[0];
  const rule=policy?.policy.rules.find(r=>r.severity===item.severity);
  if(!item.occurrence_id)return <p role="alert">{t("A current, directly cited appearance is required for this finding.")}</p>;
  return <form onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const due=rule?{policy_id:policy.id}:{due:iso(data.get("due")),manual_reason:data.get("manual_reason")};
    void send("findings/"+item.finding_id+"/followups",item.version,{
      ...due,founding_occurrence_id:item.occurrence_id,scope_key:item.scope_key
    },"Cycle opened. Assign the owner and reviewer.");
  }}>
    <p>{t("Founding appearance ·")} {item.occurrence_id.slice(0,8)} · {t(item.severity)} {t("· Confirmed")} {stamp(item.confirmed_at)}</p>
    {rule?<p>{t("Policy r")}{policy.revision} · {rule.days} {t(policy.policy.calendar.replace("_"," "))} · {policy.policy.zone}</p>:<>
      <label>{t("Due date · local time")}<input type="datetime-local" required name="due"/></label>
      <label>{t("Reason for manual deadline")}<input name="manual_reason" required maxLength={4000}/></label>
    </>}
    <button className="rvPrimary" data-open-cycle disabled={busy}><Clock3/>{t("Start follow-up")}</button>
  </form>;
}

export function Assign({id,people,period,send,busy}:ActionProps & {id:string;people:Account[]}){
  const t=useText();
  const {value,failed}=useResult(id,async signal=>{
    const [cycle,history]=await Promise.all([api<Cycle>("followups/"+id,{period}),
      all<CycleAssignment>("followups/"+id+"/assignments",period,signal)]);
    return {cycle,history};
  });
  if(failed)return <p role="alert">{t("Cannot verify assignment periods.")}</p>;
  if(!value)return <p>{t("Checking assignments…")}</p>;
  const {cycle,history}=value;
  const name=(id:string)=>people.find(p=>p.id===id)?.display_name??t("Former member");
  const member=(role:string)=>history.find(r=>!r.ends_at&&r.role===role);
  const [owner,reviewer]=[member("owner"),member("reviewer")];
  return <>
    <p>{t("Cycle")} {cycle.number} {t("· Due")} {stamp(cycle.current_due)}</p>
    <p>{t("Owner ·")} {owner?name(owner.account_id):t("Not assigned")}<br/>{t("Reviewer ·")} {reviewer?name(reviewer.account_id):t("Not assigned")}</p>
    {cycle.state!=="closed"&&<form onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const [role,account_id]=String(data.get("member")).split(":");
      void send("followups/"+id+"/assignments",cycle.version,{
        role,account_id,permissions:[role==="owner"?"submit":"verify"],reason:data.get("reason")
      },"Assignment saved. The original due date is unchanged.");
    }}>
      <label>{t("Assign or replace")}<select required name="member" defaultValue="">
        <option value="" disabled>{t("Choose a person and role")}</option>
        {["owner","reviewer"].map(role=><optgroup key={role} label={t(role==="owner"?"Owner · submit proof":"Reviewer · verify proof")}>
          {people.filter(p=>p.is_active&&p.role===(role==="owner"?"analyst":"reviewer")&&
            p.id!==member(role)?.account_id).map(p=>
            <option key={p.id} value={role+":"+p.id}>{t(role)} · {p.display_name} ({p.login})</option>)}
        </optgroup>)}
      </select></label>
      <label>{t("Assignment reason")}<input required name="reason" maxLength={4000}/></label>
      <button data-assign-cycle className="rvPrimary" disabled={busy}>{t("Save assignment")}</button>
    </form>}
    <details><summary>{t("Assignment history ·")} {history.length}</summary>
      {history.map(r=><p key={r.id}>{name(r.account_id)} · {t(r.role)}<br/>{stamp(r.starts_at)} → {r.ends_at?stamp(r.ends_at):t("Current")}</p>)}
    </details>
  </>;
}
