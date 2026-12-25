import {useText} from "../../locale";
import {useRef,useState} from "react";
import {Link} from "react-router";
import {History} from "lucide-react";
import type {CorrectionState,Edition,Report} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {useResult} from "../findings/data";
import {useLeaveGuard} from "./ReviewPanel";

type Props={row:Report;period:string;editions:Edition[];manager:boolean;url:string;refresh:()=>void};

/** A request never withdraws the current file. Delivery receipts remain edition-specific. */
export function Corrections({row,period,editions,manager,url,refresh}:Props){
  const t=useText();
  const path="reports/"+row.id+"/corrections";
  const {value,failed}=useResult(row.id+":"+row.version,signal=>all<CorrectionState>(path,period,signal));
  const [reason,write]=useState(""),[busy,wait]=useState(false),[error,fail]=useState("");
  const token=useRef({signature:"",id:""});
  useLeaveGuard(busy,!!reason.trim());
  const pending=value?.find(r=>r.state==="pending");
  const edition=(id:string)=>editions.find(e=>e.id===id);
  async function submit(){
    if(busy||!value||!reason.trim())return;
    const route=pending?"corrections/"+pending.id+"/cancel":path;
    const version=pending?.version??row.version;
    const body=pending?{reason:reason.trim()}:{reason:reason.trim(),previous_id:row.current_id};
    const signature=JSON.stringify([route,version,body]);
    if(token.current.signature!==signature)token.current={signature,id:crypto.randomUUID()};
    wait(true);fail("");
    try{
      await api(route,{method:"POST",period,key:token.current.id,version,body});
      write("");refresh();
    }catch(e){
      fail(e instanceof Fault?"The request changed or access expired. Refresh the report to check.":
        "Response not confirmed. Retry without changing the reason.");
    }finally{wait(false);}
  }
  const stale=(pending?.id??null)!==row.correction_id;
  return <article className="rvCard" data-corrections>
    <h2><History/>{t("Official corrections")} <small>{value?.length??0} {t("requests")}</small></h2>
    <div className="rvScroll rvEdit">
      {failed?<p role="alert">{t("Correction history unavailable.")}</p>:!value?<p>{t("Checking history…")}</p>:stale?
        <p role="alert">{t("Report changed. Refresh before continuing.")}</p>:<>
        <p>{t("The current Word file stays available until a verified replacement is issued. A replacement needs its own delivery receipt.")}</p>
        {pending&&<div className="rvConfirm"><strong>{t("Correction requested · r")}{edition(pending.previous_id)?.revision}</strong>
          <p dir="auto">{pending.reason}</p>
          {!manager&&<Link className="hvButton" to={url+"&stage=correction"}>{t("Edit replacement")}</Link>}
        </div>}
        {manager&&<label>{pending?t("Cancellation reason"):t("What needs correcting?")}
          <textarea value={reason} disabled={busy} maxLength={4000} rows={3} onChange={e=>write(e.target.value)}/>
        </label>}
        {pending&&manager&&<small>{t("Cancellation discards the correction draft and leaves the issued report intact.")}</small>}
        {error&&<p role="alert">{t(error)}</p>}
        {value.filter(r=>r.state!=="pending").map(r=><details key={r.id}>
          <summary>r{edition(r.previous_id)?.revision} {r.replacement_id&&" → r"+edition(r.replacement_id)?.revision} · {t(r.state)}</summary>
          <p dir="auto">{r.reason}</p>
          {r.cancellation_reason&&<p dir="auto">{r.cancellation_reason}</p>}
          <code>{t("Original ·")} {edition(r.previous_id)?.sha256}</code>
          {r.replacement_id&&<code>{t("Replacement ·")} {edition(r.replacement_id)?.sha256}</code>}
        </details>)}
      </>}
    </div>
    {manager&&value&&!stale&&<div className="rvActions">
      <button className={pending?"":"rvPrimary"} disabled={busy||!reason.trim()} onClick={submit}>
        {pending?t("Cancel correction"):t("Request correction")}</button>
    </div>}
  </article>;
}
