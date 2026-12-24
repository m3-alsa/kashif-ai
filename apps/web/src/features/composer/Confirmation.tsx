import {useState} from "react";
import {useNavigate} from "react-router";
import {ArrowRight,CheckCircle2,CircleAlert,ClipboardCheck,ShieldCheck} from "lucide-react";
import type {Confirmed,Outcome,Preflight} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import type {CaseData} from "./data";
import "./confirmation.css";

type Props={data:CaseData;busy:boolean;lock:(value:boolean)=>void;select:(id:string)=>void;denied:()=>void;
  plan?:Preflight;review:(plan?:Preflight)=>void};

/** Persist only a request key. A reload must not silently resubmit an uncertain decision. */
export function Confirmation({data,busy,lock,select,denied,plan,review}:Props){
  const task=data.task!, period=data.job.period_id;
  const path="tasks/"+task.id;
  const storage="confirm:"+period+":"+task.id+":"+task.version;
  const [pending,track]=useState(()=>sessionStorage.getItem(storage));
  const [error,fail]=useState("");
  const go=useNavigate();
  const monitor=()=>go("/monitor?case="+data.job.id+"&period="+period+"&task="+task.id,{replace:true});
  function remember(key:string|null){
    if(key)sessionStorage.setItem(storage,key);else sessionStorage.removeItem(storage);
    track(key);
  }
  async function check(){
    lock(true);fail("");review(undefined);
    try{
      if(pending){
        const result=await api<Outcome>("requests/"+pending+"?action=confirmTask",{period});
        if(result.state==="pending")return fail("Decision still pending. Check again before continuing.");
        if(result.state==="committed"){
          if(result.result_ref!==task.id)return fail("Unexpected reference. Reload the task.");
          remember(null);monitor();return;
        }
        remember(null);
      }
      const preview=await api<Preflight>(path+"/preflight",{period});
      if(preview.version!==task.version)return fail("Draft changed. Reload before reviewing.");
      review(preview);
    }catch(e){
      if(e instanceof Fault&&e.problem.code==="forbidden")return denied();
      if(pending&&e instanceof Fault&&e.problem.code==="not_found"){
        remember(null);fail("No decision was recorded. Review the latest draft again.");
      }else fail(pending?"Outcome unavailable. Check again without resubmitting.":"Could not verify this draft. Reload to check its current state.");
    }finally{lock(false);}
  }
  async function confirm(){
    if(!plan?.pins||pending||busy)return;
    const key=crypto.randomUUID();
    remember(key);lock(true);fail("");
    try{
      await api<Confirmed>(path+"/confirm",{method:"POST",body:{pins:plan.pins},key,period,version:plan.version});
      remember(null);monitor();
    }catch(e){
      review(undefined);
      if(e instanceof Fault&&e.problem.code==="forbidden")return denied();
      if(e instanceof Fault&&["invalid","version_conflict","invalid_transition"].includes(e.problem.code)){
        remember(null);fail("The draft, reader or file changed. Review all rows again.");
      }else fail("Confirmation response lost. Check the outcome before any further decision.");
    }finally{lock(false);}
  }
  return <section className="box evidencePlan">
    <div className="cBar"><div><h2><ClipboardCheck/> Evidence processing</h2>
      <small>{plan?.policy_effect??"Check every reader and working copy before queuing the task."}</small></div>
      <button type="button" data-preflight disabled={busy} onClick={check}>
        <ShieldCheck/>{pending?"Check outcome":plan?"Recheck rows":"Review task"}</button></div>
    {error&&<p role="alert">{error}</p>}
    {plan&&<div data-preview="">
      {task.rows.map((r,i)=>{
        const issue=plan.issues.find(x=>x.row_id===r.row_id);
        const file=data.files.find(f=>f.id===r.inputs[0]?.receipt_id);
        const pin=data.pins.find(p=>p.profile.id===r.profile_version_id);
        return <button key={r.operation_id} type="button" className="evLine" data-blocked={!!issue} onClick={()=>select(r.row_id)}>
          {issue?<CircleAlert/>:<CheckCircle2/>}<span>#{i+1} · {pin?.reader.name??"No reader"} {pin&&"· r"+pin.profile.revision}</span>
          <span>{file?"#"+file.number+" · "+file.original_name:"No saved file"}</span>
          <span>{issue?.message??"Ready"}</span><ArrowRight/></button>;
      })}
      <div className="cBar evDecision"><strong role="status">{plan.issues.length?
        plan.issues.length+" issues · Nothing will be queued":task.rows.length+" ready · All rows will be queued together"}</strong>
        <button type="button" data-confirm-task className="primary" disabled={busy||!!pending||!plan.pins||!!plan.issues.length}
          onClick={confirm}>Confirm processing <ArrowRight/></button></div>
    </div>}
  </section>;
}
