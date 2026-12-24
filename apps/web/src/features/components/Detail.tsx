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

function Policy({row,settings,total,period,saved}:{row:Component;settings:SettingsView;total:number;period:string;saved:()=>void}){
  const [active,enable]=useState(row.active),[values,patch]=useState(settings.values);
  const [reason,choose]=useState(""),[busy,wait]=useState(false),[error,fail]=useState("");
  const [preview,review]=useState(false);
  const model=row.kind==="local_model";
  const [release,setRelease]=useState(row.release);
  const dirty=release!==row.release||active!==row.active||values.some((v,i)=>v.value!==settings.values[i].value);
  const guard=useBlocker(dirty||busy);
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&window.confirm("Discard unsaved changes?"))guard.proceed();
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
    <div className="cpLine"><h2><Settings2/> {model?"Local model":"Reader policy"}</h2><small>Version {settings.version}</small></div>
    <label className="cpSwitch"><input type="checkbox" data-enable="" checked={active} disabled={preview}
      onChange={e=>enable(e.target.checked)}/> Enable for new work</label>
    {model&&<label>LM Studio model ID
      <input data-model-id value={release} maxLength={96} disabled={preview} onChange={e=>setRelease(e.target.value)}/>
      <small>Local server · 127.0.0.1 · Only abstract labels are shared.</small>
    </label>}
    {values.map(({key,value},i)=>{
      const interval=key==="sample_interval_seconds",base=settings.defaults.find(v=>v.key===key)?.value;
      return <label key={key}>{interval?"Check interval":"Consider stale after"}
        <select name={key} value={value} disabled={preview} onChange={e=>patch(values.map(v=>v.key===key?{key,value:e.target.value as MonitorOption["value"]}:v))}>
          {(interval?[15,30,60]:[120,300,600]).map(n=><option key={n} value={n}>{n} seconds</option>)}
        </select>
        <small>{base===value?"Default":"Custom · default "+base+" seconds"}</small>
      </label>;
    })}
    <label>Reason for change<select value={reason} data-reason="" disabled={preview} onChange={e=>choose(e.target.value)}>
      <option value="">Select reason</option>
      {["maintenance","quality_review","monitoring_policy","return_to_service"].map(r=><option key={r} value={r}>{label(r)}</option>)}
    </select></label>
    {preview?<div className="cpReview" data-review-policy="">
      <strong>Review changes</strong>
      {active!==row.active&&<p>{row.active?"Enabled → Disabled":"Disabled → Enabled"}</p>}
      {values.map((v,i)=>v.value!==settings.values[i].value&&<p key={v.key}>{label(v.key)} · {settings.values[i].value} → {v.value}</p>)}
      {model?<p>Model · {release}. A change invalidates pending requests.</p>:
        <p>{total} linked operations, including history. Pinned revisions are preserved.</p>}
      {!model&&!active&&<p>New selections stop. Running sample tasks wait at their next checkpoint.</p>}
      <div className="cpActions"><button disabled={busy} onClick={()=>review(false)}>Edit</button>
        <button data-confirm-policy="" disabled={busy} className="primary" onClick={save}>Confirm changes</button></div>
    </div>:<div className="cpActions">
      <button onClick={()=>patch(settings.defaults)}>Use defaults</button>
      <button data-review="" className="primary" disabled={!dirty||!reason||(model&&!release.trim())} onClick={()=>review(true)}>Review <ArrowRight/></button>
    </div>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export function Detail({row,period,reload}:Props){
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
  },[path,tick,row.version]);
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
    <div className="cpLine"><div><h1>{nameOf(row)}</h1>
      <p>{row.source?.toUpperCase()} {label(row.kind)} · {row.release} · Contract v{row.contract_version}</p></div>
      <div className="cpActions">{row.reader_id&&<Link className="button" to={"/integrations/"+row.source+"?reader="+row.reader_id}>Reading library</Link>}
        <button disabled={busy} onClick={()=>{if(!data||(!row.reader_id&&row.kind!=="local_model")||window.confirm("Reload this view and discard any unsaved changes?")){notify("");reset();}}}><RefreshCw/> Reload</button></div></div>
    {notice&&<p role="status" data-policy-saved="">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {mismatch&&<p role="alert">The policy changed. Reload to see its current version.</p>}
    {!data&&!error&&<p role="status">Loading measurements…</p>}
    {data&&<div className="cpDetail" data-detail={row.source??row.kind} data-active={row.active}>
      <div className="cpStack">
        <section className="box">
          <div className="cpLine"><h2><Activity/> Readiness</h2><div className="cpActions">{row.active?"Enabled":"Disabled"} <Status row={row}/></div></div>
          <p>{row.reader_id?"Local contract and format self-test. Resource usage is measured on the sample worker.":
            row.kind==="local_model"?"The worker checks the configured ID in the local model catalog. Generation is verified per request.":row.kind==="worker"?"Sample worker process CPU and memory, with free space on the evidence volume.":"Broker connectivity observed by the local worker."}
            {row.stale&&row.measured_at?" Last sample is stale.":""}</p>
          {!data.samples.total?<p>No measurements yet.</p>:<div className="cpScroll"><table>
            <thead><tr><th>Sample time</th><th>Result</th><th>CPU</th><th>Memory</th><th>Disk free</th></tr></thead>
            <tbody>{data.samples.items.map((m,i)=><tr key={i}><td data-label="Sample time">{time(m.measured_at)}</td><td data-label="Result">{label(m.readiness)}</td>
              <td data-label="CPU">{m.cpu_pct===null?"Unknown":m.cpu_pct+"%"}</td><td data-label="Memory">{bytes(m.memory_bytes)}</td><td data-label="Disk free">{bytes(m.free_bytes)}</td></tr>)}</tbody>
          </table></div>}
          {data.samples.next_cursor&&<button disabled={busy} onClick={()=>more("measurements")}>Older samples</button>}
        </section>
        {row.kind==="local_model"&&<section className="box">
          <h2><ClipboardList/> Local queue</h2>
          <p>{row.waiting??0} waiting · Oldest wait {row.wait_seconds??0} s · One active request · 90 s timeout</p>
          <p>{!row.active?"Enable the model to start checks.":({
            credentials:"LM Studio denied access. Check the worker credential.",
            not_listed:"The configured model ID was not listed by LM Studio.",
            offline:"The worker could not reach the local server.",
            invalid:"Check the local response format and credential file.",
            ready:"The configured model was listed at the last check.",
            unknown:"Waiting for the first check of this configuration."
          })[row.diagnostic??"unknown"]}</p>
        </section>}
        {row.reader_id&&<section className="box">
          <h2><ClipboardList/> Linked operations · {data.impact.total}</h2>
          {data.impact.total?<div className="cpScroll"><table>
            <thead><tr><th>Task / engagement</th><th>Step</th><th>Pinned release</th><th>Operation</th></tr></thead>
            <tbody>{data.impact.items.map(item=><tr key={item.id} data-impact="">
              <td data-label="Task"><Link to={(item.task_state==="draft"?"/composer":"/monitor")+"?case="+item.engagement_id+"&period="+period+"&task="+item.task_id}>{item.task}</Link>
                <small>{item.engagement} · {label(item.task_state)}</small></td>
              <td data-label="Step">{item.position}</td><td data-label="Pinned release">{item.release} · r{item.revision}</td><td data-label="Operation">{label(item.state)}</td></tr>)}</tbody>
          </table></div>:<p>No operations pinned to this reader.</p>}
          {data.impact.next_cursor&&<button disabled={busy} onClick={()=>more("impact")}>More operations</button>}
        </section>}
        {(row.reader_id||row.kind==="local_model")&&<section className="box">
          <div className="cpLine"><h2>Recent policy changes</h2><Link to="/audit">Audit log</Link></div>
          {data.settings.history.length?<div className="cpScroll"><table>
            <thead><tr><th>Changed at</th><th>Manager</th><th>Record</th><th>Reason</th></tr></thead>
            <tbody>{data.settings.history.map((item,i)=><tr key={i}>
              <td data-label="Changed at">{time(item.occurred_at)}</td><td data-label="Manager">{item.actor}</td>
              <td data-label="Record">{item.action==="toggleReader"?"Availability":"Policy"} · v{item.version}</td>
              <td data-label="Reason">{item.reason?label(item.reason):"Reading library"}</td></tr>)}</tbody>
          </table></div>:<p>No policy changes recorded.</p>}
        </section>}
      </div>
      {!row.reader_id&&row.kind!=="local_model"?<section className="box"><h2>Infrastructure</h2><p>Read-only. This component is managed by the local deployment.</p></section>:
        !mismatch&&<Policy key={data.settings.version} row={row} settings={data.settings} total={data.impact.total}
          period={period} saved={()=>{notify("Reader policy saved.");reset();}}/>}
    </div>}
  </>;
}
