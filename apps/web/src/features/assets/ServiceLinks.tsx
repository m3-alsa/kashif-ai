import {useState} from "react";
import type {ServiceLink,ServiceReview} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {api,explain} from "../access/api";
import {Paged} from "../tables/Paging";

const labels:Record<ServiceLink["state"],string>={
  eligible:"Matching service · Review required",accepted:"Service link accepted",detached:"Service link removed",
  rejected:"Service link rejected",ambiguous:"Multiple or conflicting source records",
  coverage:"Coverage differs",time:"Observation windows are missing or do not overlap",
  port:"No matching open port",transport:"Transport missing or inconsistent",
  address:"Address mismatch",endpoint:"Host name or endpoint differs"
};

type Props={analyst:boolean;period:string;reload:()=>void;inspect:(id:string)=>void};
function Association({row,analyst,period,reload,inspect}:Props&{row:ServiceLink}){
  const t=useText();
  const [reason,note]=useState(""),[busy,wait]=useState(false),[error,fail]=useState("");
  const [attempt,remember]=useState<{key:string;body:ServiceReview}>();
  const actions:ServiceReview["action"][]=row.state==="accepted"?["detach"]:
    row.state==="rejected"?["accept"]:["eligible","detached"].includes(row.state)?["accept","reject"]:[];
  async function decide(action:ServiceReview["action"]){
    if(busy||!reason.trim())return;
    const intent=attempt??{key:crypto.randomUUID(),body:{action,token:row.token,reason:reason.trim()}};
    remember(intent);wait(true);fail("");
    try{
      await api("findings/"+row.finding_id+"/service-links",
        {method:"POST",period,version:row.version,...intent});
      reload();
    }catch(e){fail(explain(e));wait(false);}
  }
  const date=(time:string|null)=>time?new Date(time).toLocaleString(document.documentElement.lang):t("Not recorded");
  return <details className="atLink" data-service-link={row.state}>
    <summary data-review-link><bdi>{row.title}</bdi><small>{t(labels[row.state])}</small></summary>
    <strong dir="ltr">{row.address} · {row.port??"?"}/{row.transport??"?"}</strong>
    {row.reason&&<p><bdi>{row.reason}</bdi></p>}
    <small>{t("Inventory is context. Review the finding separately.")}</small>
    <button onClick={()=>inspect(row.inventory_observation)}><span>Nmap · {date(row.inventory_time)}
      <code>{row.inventory_path}</code></span></button>
    <button onClick={()=>inspect(row.result_observation)}><span>Nuclei · {date(row.result_time)}
      <code>{row.result_path}</code></span></button>
    {analyst&&actions.length>0&&<>
      <label>{t("Decision reason")}<textarea data-link-reason rows={2} maxLength={4000} value={reason}
        disabled={!!attempt} onChange={e=>note(e.target.value)}/></label>
      <div>{actions.map(a=><button data-link-action={a} key={a} disabled={!reason.trim()||busy||!!attempt&&attempt.body.action!==a}
        onClick={()=>decide(a)}>{t(attempt?.body.action===a&&error?"Retry":a==="detach"?"Remove link":a==="accept"?"Link service":"Reject")}</button>)}</div>
      {error&&<p role="alert">{t(error)} <button onClick={reload}>{t("Refresh")}</button></p>}
    </>}
  </details>;
}

export function ServiceLinks({rows,...props}:Props&{rows:ServiceLink[]}){
  const t=useText();
  if(!rows.length)return null;
  return <section className="atAssociations"><h3>{t("Service evidence")} · {rows.length}</h3>
    <Paged rows={rows}>{page=>page.map(row=><Association key={row.token} row={row} {...props}/>)}</Paged>
  </section>;
}
