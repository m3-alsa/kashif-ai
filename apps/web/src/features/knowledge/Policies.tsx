import {useText} from "../../locale";
import {useState} from "react";
import type {Client,Deadline,PolicyView} from "../../../../../docs/api/contracts";
import {useResult,stamp} from "../findings/data";
import {all} from "../assets/data";

const levels:Deadline["severity"][]=["critical","high","medium","low","info"];
type Props={client:Client;period:string;busy:boolean;save:(request:{path:string;body:object})=>void};

/** Calendar rules are client decisions. Imported due dates never enter this editor. */
export function Policies({client,period,busy,save}:Props){
  const t=useText();
  const [editing,edit]=useState(false);
  const path="clients/"+client.id+"/deadline-policies";
  const history=useResult(path,signal=>all<PolicyView>(path,period,signal));
  const latest=history.value?.[0]?.policy;
  const [empty,warn]=useState(false);
  return <article className="kbForm">
    <h2>{client.name} · {client.reference}</h2>
    {!client.active?<p>{t("This client is inactive.")}</p>:!editing?
      <button disabled={!history.value} data-new-policy onClick={()=>edit(true)}>{t("Create policy revision")}</button>:
      <form className="kbForm" onSubmit={e=>{
        e.preventDefault();
        const data=new FormData(e.currentTarget);
        const rules=levels.filter(level=>data.get(level)).map(severity=>({severity,days:Number(data.get(severity))}));
        if(!rules.length){warn(true);return;}
        const effective_at=new Date(String(data.get("effective"))+"Z").toISOString();
        save({path,body:{rules,calendar:data.get("calendar"),zone:data.get("zone"),effective_at}});
      }}>
        <label>{t("Calendar")}<select name="calendar" defaultValue={latest?.calendar}>
          <option value="calendar_days">{t("All calendar days")}</option><option value="weekdays">{t("Weekdays · Monday to Friday")}</option>
        </select></label>
        <div className="kbSearch">
          <label>{t("Time zone")}<input dir="ltr" required name="zone" defaultValue={latest?.zone??"UTC"} maxLength={64} placeholder="Asia/Riyadh"/></label>
          <label>{t("Effective from · UTC")}<input dir="ltr" name="effective" type="datetime-local" required/></label>
        </div>
        <small>{t("Enter days for each covered severity. Blank levels require a justified deadline.")}</small>
        <div className="kbStats">{levels.map(level=><label key={level}>{t(level)}
          <input type="number" name={level} min={1} max={3650} step={1} defaultValue={latest?.rules.find(r=>r.severity===level)?.days}/>
        </label>)}</div>
        {empty&&<p role="alert">{t("Provide at least one deadline.")}</p>}
        <button data-save-policy className="kbPrimary" disabled={busy}>{t("Approve new revision")}</button>
      </form>}
    {history.failed?<p role="alert">{t("Could not check policies.")}</p>:!history.value?<p>{t("Checking…")}</p>:
      history.value.length?history.value.map(({policy,revision,id})=>
        <div className="kbRecord" key={id} data-policy>
          <b>{t("Revision")} {revision}</b> · {policy.zone} · {t(policy.calendar.replace("_"," "))}
          <p>{t("Effective")} {stamp(policy.effective_at)}</p>
          <p>{policy.rules.map(r=>t(r.severity)+" "+r.days+t("d")).join(" · ")}</p>
        </div>):<p>{t("No policy approved yet.")}</p>}
  </article>;
}
