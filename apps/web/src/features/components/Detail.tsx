import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {useText} from "../../locale";
import {useEffect,useState} from "react";
import {Link,useBlocker} from "react-router";
import {Activity,ArrowRight,ClipboardList,RefreshCw,Settings2} from "lucide-react";
import type {Component,ComponentImpactPage,MeasurementPage,MonitorOption,SettingsView} from "../../../../../docs/api/contracts";
import {api,explain} from "../access/api";
import {label,time} from "../readers/library";
import {nameOf,Status} from "./Status";

const bytes=(n:number|null)=>n===null?"Unknown":n>=2**30?(n/2**30).toFixed(2)+" GiB":(n/2**20).toFixed(1)+" MiB";
type Details={settings:SettingsView;samples:MeasurementPage;impact:ComponentImpactPage};
type Props={row:Component;period:string;reload:()=>void};

// Readiness comes from the worker. Browser settings never receive a token or contact LM Studio.
function ModelDiagnostic({row}:{row:Component}){
  const t=useText();
  const messages={
    credentials:"LM Studio rejected access. Check the API token in lm-token.txt on the worker.",
    not_listed:"The configured model ID was not listed by LM Studio.",
    offline:"The worker could not reach the local server.",
    invalid:"Check the local response format and credential file.",
    ready:"Model listed. Generation is checked separately for each request.",
    unknown:"Waiting for the first check of this configuration."
  };
  const message=!row.active?"Enable the model to start checks.":
    row.stale&&row.measured_at?"Last sample is stale.":messages[row.diagnostic??"unknown"];
  return <small role="status"><bdi dir="ltr">127.0.0.1:1234</bdi> · {t(message)}</small>;
}

export function Policy({row,settings,total,period,saved}:{row:Component;settings:SettingsView;total:number;period:string;saved:()=>void}){
  const t=useText();
  const [active,enable]=useState(row.active),[values,patch]=useState(settings.values);
  const [reason,choose]=useState(""),[busy,wait]=useState(false),[error,fail]=useState("");
  const [preview,review]=useState(false);
  const model=row.kind==="local_model";
  const [release,setRelease]=useState(row.release);
  const dirty=release!==row.release||active!==row.active||values.some((v,i)=>v.value!==settings.values[i].value);
  const guard=useBlocker(dirty||busy);
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&window.confirm(t("Discard unsaved changes?")))guard.proceed();
      else guard.reset();
    }
  },[guard,busy]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);
  async function save(){
    if(!dirty||!reason||busy||!preview)return;
    wait(true);fail("");
    try{
      await api("components/"+row.id,{period,method:"PUT",version:settings.version,key:crypto.randomUUID(),
        body:{active,reason,values,...(model?{model_release:release}:{})}});
      saved();
    }catch(e){fail(explain(e));wait(false);}
  }
  return <section className="box cpPolicy">
    <div className="cpLine"><h2><Settings2/> {model?t("Local model"):t("Reader policy")}</h2><small>{t("Version")} {settings.version}</small></div>
    <label className="cpSwitch"><input type="checkbox" data-enable="" checked={active} disabled={preview}
      onChange={e=>enable(e.target.checked)}/> {t("Enable for new work")}</label>
    {model&&<label>{t("LM Studio model ID")}
      <input data-model-id value={release} maxLength={96} disabled={preview} onChange={e=>setRelease(e.target.value)}/>
      <small>{t("Only abstract labels are shared.")}</small>
    </label>}
    {model&&<ModelDiagnostic row={row}/>}
    {values.map(({key,value},i)=>{
      const interval=key==="sample_interval_seconds",base=settings.defaults.find(v=>v.key===key)?.value;
      return <label key={key}>{interval?t("Check interval"):t("Consider stale after")}
        <select name={key} value={value} disabled={preview} onChange={e=>patch(values.map(v=>v.key===key?{key,value:e.target.value as MonitorOption["value"]}:v))}>
          {(interval?[15,30,60]:[120,300,600]).map(n=><option key={n} value={n}>{n} {t("seconds")}</option>)}
        </select>
        <small>{base===value?t("Default"):t("Custom · default")+" "+base+" "+t("seconds")}</small>
      </label>;
    })}
    <label>{t("Reason for change")}<select value={reason} data-reason="" disabled={preview} onChange={e=>choose(e.target.value)}>
      <option value="">{t("Select reason")}</option>
      {["maintenance","quality_review","monitoring_policy","return_to_service"].map(r=><option key={r} value={r}>{t(label(r))}</option>)}
    </select></label>
    {preview?<div className="cpReview" data-review-policy="">
      <strong>{t("Review changes")}</strong>
      {active!==row.active&&<p>{row.active?t("Enabled → Disabled"):t("Disabled → Enabled")}</p>}
      {values.map((v,i)=>v.value!==settings.values[i].value&&<p key={v.key}>{t(label(v.key))} · {settings.values[i].value} → {v.value}</p>)}
      {model?<p>{t("Model ·")} {release}{t(". A change invalidates pending requests.")}</p>:
        <p>{total} {t("linked operations, including history. Pinned revisions are preserved.")}</p>}
      {!model&&!active&&<p>{t("New selections stop. Running sample tasks wait at their next checkpoint.")}</p>}
      <div className="cpActions"><button disabled={busy} onClick={()=>review(false)}>{t("Edit")}</button>
        <button data-confirm-policy="" disabled={busy} className="primary" onClick={save}>{t("Confirm changes")}</button></div>
    </div>:<div className="cpActions">
      <button onClick={()=>patch(settings.defaults)}>{t("Use defaults")}</button>
      <button data-review="" className="primary" disabled={!dirty||!reason||(model&&!release.trim())} onClick={()=>review(true)}>{t("Review")} <ArrowRight/></button>
    </div>}
    {error&&<p role="alert">{t(error)}</p>}
  </section>;
}

function ServiceControl({row,period,reload}:Props){
  const t=useText();
  const [review,confirm]=useState(false),[busy,wait]=useState(false),[error,fail]=useState("");
  const [clock,update]=useState(Date.now);
  const state=row.control_state??"idle";
  const cooling=row.requested_at&&Date.parse(row.requested_at)+60000>clock;
  const title=row.control==="restart_worker"?"Restart worker":"Reconnect broker";
  useEffect(()=>{
    if(!cooling)return;
    const timer=setInterval(()=>update(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[cooling]);
  async function send(){
    if(!review||busy||state==="pending"||cooling)return;
    fail("");wait(true);
    try{
      await api("components/"+row.id,{method:"PUT",period,key:crypto.randomUUID(),version:row.version,
        body:{active:true,values:[],reason:row.control}});
      reload();
    }catch(e){fail(explain(e));}
    finally{wait(false);confirm(false);}
  }
  return <section className="box cpStack" data-control-state={state}>
    <h2><RefreshCw/>{t("Service maintenance")}</h2>
    <p>{t(row.control==="restart_worker"?
      "The worker finishes current work before Compose restarts it. Queued work is retained.":
      "Reopen the worker connection to RabbitMQ. The broker and stored messages stay in place.")}</p>
    {row.requested_at&&<small>{t("Last request")} · {time(row.requested_at)}</small>}
    <p role="status">{t(({idle:"Only the manager can request this action.",
      pending:"Waiting for a new service measurement. This request expires after five minutes.",
      observed:"New service start observed. Check current readiness above.",
      expired:"No new start confirmed within five minutes. Check the service in Compose."})[state])}</p>
    {review?<div className="cpReview">
      <strong>{t(title)} · {t(nameOf(row))}</strong>
      <p>{t("Processing may pause briefly. This action is recorded in the audit log.")}</p>
      <div className="cpActions"><button disabled={busy} onClick={()=>confirm(false)}>{t("Cancel")}</button>
        <button className="primary" data-approve-control="" disabled={busy} onClick={send}>{t("Confirm action")}</button></div>
    </div>:<button data-service-control="" onClick={()=>confirm(true)} disabled={busy||state==="pending"||!!cooling}>
      <RefreshCw/>{t(title)}</button>}
    {cooling&&state!=="pending"&&<small>{t("Allow one minute between requests.")}</small>}
    {error&&<p role="alert">{t(error)}</p>}
    <Link to="/audit">{t("Audit log")}</Link>
  </section>;
}

export function Detail({row,period,reload}:Props){
  const t=useText();
  const [data,show]=useState<Details>(),[error,fail]=useState(""),[notice,notify]=useState("");
  const [tick,refresh]=useState(0),[busy,wait]=useState(false);
  const path="components/"+row.id;
  useEffect(()=>{
    let stale=false;
    fail("");
    Promise.all([api<SettingsView>(path+"/settings"),api<MeasurementPage>(path+"/measurements?limit=8"),
      api<ComponentImpactPage>(path+"/impact?limit=10")])
      .then(([settings,samples,impact])=>{if(!stale)show({settings,samples,impact});})
      .catch(e=>{if(!stale)fail(explain(e));});
    return ()=>{stale=true;};
  },[path,tick,row.version,row.control_state]);
  async function more(key:"impact"|"measurements"){
    if(!data||busy)return;
    wait(true);
    try{
      if(key==="impact"){
        const next=await api<ComponentImpactPage>(path+"/impact?limit=10&cursor="+encodeURIComponent(data.impact.next_cursor!));
        show({...data,impact:{...next,items:data.impact.items.concat(next.items)}});
      }else{
        const next=await api<MeasurementPage>(path+"/measurements?limit=8&cursor="+encodeURIComponent(data.samples.next_cursor!));
        show({...data,samples:{...next,items:data.samples.items.concat(next.items)}});
      }
    }catch(e){fail(explain(e));}finally{wait(false);}
  }
  function reset(){
    show(undefined);refresh(t=>t+1);reload();
  }
  const mismatch=data&&row.version!==data.settings.version;
  return <>
    <div className="cpLine"><div><SectionTitle area="components">{row.reader_name??t(nameOf(row))}</SectionTitle>
      <p>{row.source?.toUpperCase()} {t(label(row.kind))} · {row.release} {t("· Contract v")}{row.contract_version}</p></div>
      <div className="cpActions">{row.reader_id&&<Link className="button" to={"/integrations/"+row.source+"?reader="+row.reader_id}>{t("Reading library")}</Link>}
        <button disabled={busy} onClick={()=>{if(!data||(!row.reader_id&&row.kind!=="local_model")||window.confirm(t("Reload this view and discard any unsaved changes?"))){notify("");reset();}}}><RefreshCw/> {t("Reload")}</button></div></div>
    {notice&&<p role="status" data-policy-saved="">{t(notice)}</p>}
    {error&&<p role="alert">{t(error)}</p>}
    {mismatch&&<p role="alert">{t("The policy changed. Reload to see its current version.")}</p>}
    {!data&&!error&&<p role="status">{t("Loading measurements…")}</p>}
    {data&&<div className="cpDetail" data-detail={row.source??row.kind} data-active={row.active}>
      <div className="cpStack">
        <section className="box">
          <div className="cpLine"><h2><Activity/> {t("Readiness")}</h2><div className="cpActions">{row.active?t("Enabled"):t("Disabled")} <Status row={row}/></div></div>
          <p>{row.reader_id?t("Local contract and format self-test. Resource usage is measured on the sample worker."):
            row.kind==="local_model"?t("The worker checks the configured ID in the local model catalog. Generation is verified per request."):row.kind==="worker"?t("Sample worker process CPU and memory, with free space on the evidence volume."):t("Broker connectivity observed by the local worker.")}
            {row.stale&&row.measured_at?t("Last sample is stale."):""}</p>
          {!data.samples.total?<p>{t("No measurements yet.")}</p>:<Paged rows={data.samples.items}>{pageRows=><div className="cpScroll"><table>
            <thead><tr><th>{t("Sample time")}</th><th>{t("Result")}</th><th>{t("CPU")}</th><th>{t("Memory")}</th><th>{t("Disk free")}</th></tr></thead>
            <tbody>{pageRows.map((m,i)=><tr key={i}><td data-label="Sample time">{time(m.measured_at)}</td><td data-label="Result">{t(label(m.readiness))}</td>
              <td data-label="CPU">{m.cpu_pct===null?t("Unknown"):m.cpu_pct+"%"}</td><td data-label="Memory">{t(bytes(m.memory_bytes))}</td><td data-label="Disk free">{t(bytes(m.free_bytes))}</td></tr>)}</tbody>
          </table></div>}</Paged>}
          {data.samples.next_cursor&&<button disabled={busy} onClick={()=>more("measurements")}>{t("Older samples")}</button>}
        </section>
        {row.kind==="local_model"&&<section className="box">
          <h2><ClipboardList/> {t("Local queue")}</h2>
          <p>{row.waiting??0} {t("waiting · Oldest wait")} {row.wait_seconds??0} {t("s · One active request · 240 s timeout")}</p>

        </section>}
        {row.reader_id&&<section className="box">
          <h2><ClipboardList/> {t("Linked operations ·")} {data.impact.total}</h2>
          {data.impact.total?<Paged rows={data.impact.items}>{pageRows=><div className="cpScroll"><table>
            <thead><tr><th>{t("Task / engagement")}</th><th>{t("Step")}</th><th>{t("Pinned release")}</th><th>{t("Operation")}</th></tr></thead>
            <tbody>{pageRows.map(item=><tr key={item.id} data-impact="">
              <td data-label="Task"><Link to={(item.task_state==="draft"?"/composer":"/monitor")+"?case="+item.engagement_id+"&period="+period+"&task="+item.task_id}>{item.task}</Link>
                <small>{item.engagement} · {label(item.task_state)}</small></td>
              <td data-label="Step">{item.position}</td><td data-label="Pinned release">{item.release} · r{item.revision}</td><td data-label="Operation">{label(item.state)}</td></tr>)}</tbody>
          </table></div>}</Paged>:<p>{t("No operations pinned to this reader.")}</p>}
          {data.impact.next_cursor&&<button disabled={busy} onClick={()=>more("impact")}>{t("More operations")}</button>}
        </section>}
        {(row.reader_id||row.kind==="local_model"||row.control)&&<section className="box">
          <div className="cpLine"><h2>{t("Recent policy changes")}</h2><Link to="/audit">{t("Audit log")}</Link></div>
          {data.settings.history.length?<Paged rows={data.settings.history}>{pageRows=><div className="cpScroll"><table>
            <thead><tr><th>{t("Changed at")}</th><th>{t("Manager")}</th><th>{t("Record")}</th><th>{t("Reason")}</th></tr></thead>
            <tbody>{pageRows.map((item,i)=><tr key={i}>
              <td data-label="Changed at">{time(item.occurred_at)}</td><td data-label="Manager">{item.actor}</td>
              <td data-label="Record">{row.control?t("Service maintenance"):item.action==="toggleReader"?t("Availability"):t("Policy")} · v{item.version}</td>
              <td data-label="Reason">{item.reason==="restart_worker"?t("Restart worker"):item.reason==="reconnect_broker"?t("Reconnect broker"):item.reason?t(label(item.reason)):t("Reading library")}</td></tr>)}</tbody>
          </table></div>}</Paged>:<p>{t("No policy changes recorded.")}</p>}
        </section>}
      </div>
      {row.control?<ServiceControl key={row.version} row={row} period={period} reload={reload}/>:
        !row.reader_id&&row.kind!=="local_model"?<section className="box"><h2>{t("Infrastructure")}</h2><p>{t("Read-only. This component is managed by the local deployment.")}</p></section>:
        !mismatch&&<Policy key={data.settings.version} row={row} settings={data.settings} total={data.impact.total}
          period={period} saved={()=>{notify("Policy saved.");reset();}}/>}
    </div>}
  </>;
}
