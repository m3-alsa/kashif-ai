import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {AlertTriangle,CheckCircle2} from "lucide-react";
import {api,Fault,explain} from "../access/api";
import {captions,type Intent,type Run} from "./data";

type Props={request:Intent;run:Run;period:string;close:(message?:string)=>void};
export function Control({request,run,period,close}:Props){
  const t=useText();
  const dialog=useRef<HTMLDialogElement>(null);
  const [reason,set]=useState("");
  const [busy,wait]=useState(false);
  const [retry,hold]=useState<{key:string;version:number}>();
  const [error,fail]=useState("");
  const {action,row,affected,downstream}=request;
  const current=row&&run.rows.find(r=>r.id===row.id);
  // A block counter can advance while a reason is being typed. Preserve the decision
  // only if the same operation is in the same state, and freeze the version on retry.
  const version=retry?.version??current?.version??request.version;
  const risky=action==="cancel"||action==="skip";
  const changed=row?current?.state!==row.state||current?.reason!==row.reason:version!==run.version;
  useEffect(()=>{dialog.current?.showModal();},[]);
  async function send(){
    const key=retry?.key||crypto.randomUUID();
    wait(true);
    try{
      await api((row?"operations/"+row.id:"tasks/"+run.id)+"/actions",{
        method:"POST",body:{action,reason},version,period,key});
      close(captions[action]);
    }catch(e){
      if(e instanceof Fault&&!["unavailable","pending"].includes(e.problem.code)){
        hold(undefined);fail(e.problem.code==="invalid_transition"?"Action unavailable. Review the current state and receipt.":explain(e));
      }else{hold({key,version});fail("Unconfirmed response. Retry this same decision.");}
    }finally{wait(false);}
  }
  return <dialog className="mDialog" ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <form onSubmit={e=>{e.preventDefault();if(!busy&&reason.trim())void send();}}>
      <h2>{risky?<AlertTriangle/>:<CheckCircle2/>}{t(captions[action])} {row?t("operation #")+row.position:t("task #")+run.number}</h2>
      <p>{affected} {t(affected===1?"operation":"operations")} {t("in scope.")} {risky&&downstream>0?
        downstream+(downstream===1?t(" dependent operation will"):t(" dependent operations will"))+t(" be skipped. This creates a coverage gap."):
        action==="pause"?t("Running blocks finish before the task pauses."):action==="reconcile"?
        t("Check for an existing result before allowing further work."):t("Previously completed work is kept.")}</p>
      <label>{t("Reason")}<textarea name="reason" required maxLength={4000} rows={3} value={reason} autoFocus
        disabled={busy||!!retry} onChange={e=>set(e.target.value)}/></label>
      {changed&&!retry&&<p role="alert">{t("State changed. Close and review this decision.")}</p>}
      {error&&<p role="alert">{t(error)}</p>}
      <div><button type="button" disabled={busy} onClick={()=>close()}>{t("Close")}</button>
        <button className={risky?"mDanger":"primary"} type="submit" disabled={busy||!reason.trim()||(changed&&!retry)}>
          {retry?t("Retry request"):t("Confirm ")+t(captions[action]).toLowerCase()}</button></div>
    </form>
  </dialog>;
}
