import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {useText,formatCount} from "../../locale";
import {useEffect,useState} from "react";
import {Link,useNavigationType,useSearchParams} from "react-router";
import {ListTodo,TimerOff,MailQuestion,CheckCheck,Activity,ArrowLeft,ChevronRight,Cpu,FileCode2,FileJson2,Layers3,RefreshCw,Search,Server} from "lucide-react";
import type {Component,Diagnostics,Session} from "../../../../../docs/api/contracts";
import {api,explain} from "../access/api";
import {label,pages,time} from "../readers/library";
import {Detail} from "./Detail";
import {nameOf,state,Status} from "./Status";
import "./components.css";

type Overview={rows:Component[];stats:Diagnostics};

function Capacity({stats:s}:{stats:Diagnostics}){
  const t=useText();
  const mode=s.admission??"unknown";
  return <section className="cpCapacity" aria-label={t("Worker host resources")} data-pressure={mode}>
    <div><strong><Cpu/> {t("Worker host")}</strong><small>{s.sampled_at?time(s.sampled_at):t("Waiting for a sample")}</small></div>
    {([["CPU",s.host_cpu],["Memory",s.host_memory]] as const).map(([title,n])=>
      <div key={title}><small>{t(title)}</small><strong>{n==null?t("Unavailable"):n.toFixed(1)+"%"}</strong>
        {n!=null&&<meter aria-label={t(title)} min={0} max={100} high={90} low={75} optimum={25} value={n}/>}</div>)}
    <div><small>{t("Evidence disk free")}</small><strong>{s.free_bytes==null?t("Unavailable"):(s.free_bytes/2**30).toFixed(2)+" GiB"}</strong></div>
    <div><small>{t("Oldest ready job")}</small><strong>{s.wait_seconds==null?"—":<bdi>{s.wait_seconds} {t("seconds")}</bdi>}</strong></div>
    <div role="status"><strong>{t(({normal:"Normal",limited:"Limited",paused:"Paused",unknown:"No fresh reading"})[mode])}</strong>
      <small>{t(({normal:"Normal processing cadence",limited:"Heavy work checked every 5 s",paused:"New heavy work held",unknown:"Check the worker and refresh"})[mode])}</small>
    </div>
    {mode==="unknown"&&<small className="cpMissing">{s.sampled_at
      ?t("The API responded. No worker measurement in the last 90 seconds. Check the processing worker. This page refreshes every 30 seconds.")
      :t("Waiting for the first worker measurement. Check that the processing worker is running.")}</small>}
  </section>;
}

function Summary({stats:s}:{stats:Diagnostics}){
  const t=useText();
  return <div className="cpSummary">
    <div><span><Activity/> {t("Workflow snapshot")}</span><small>{time(s.measured_at)}</small></div>
    {([["Queued jobs",s.pending,ListTodo],["Expired leases",s.stale_leases,TimerOff],["Unconfirmed events",s.unconfirmed,MailQuestion],
      ["Committed effects",s.committed_effects,CheckCheck]] as const).map(([title,n,Icon])=>
      <div key={title}><Icon/><small>{t(title)}</small><strong>{formatCount(n)}</strong></div>)}
  </div>;
}

export function Components({session}:{session:Session}){
  const t=useText();
  const [params,set]=useSearchParams();
  const [overview,show]=useState<Overview>(),[error,fail]=useState(""),[tick,refresh]=useState(0);
  const id=params.get("id"),reader=params.get("reader"),filter=params.get("status")??"",q=params.get("q")??"";
  const selected=id||reader;
  const pending=overview?.rows.some(row=>row.id===id&&row.control_state==="pending");
  // Keep keystrokes synchronous while React Router commits the shareable URL.
  const [search,type]=useState(q);
  const navigation=useNavigationType();
  useEffect(()=>{if(navigation==="POP"||selected||!q)type(q);},[navigation,q,selected]);
  useEffect(()=>{
    let stale=false;
    fail("");
    Promise.all([pages<Component>("components"),api<Diagnostics>("diagnostics")])
      .then(([rows,stats])=>{if(!stale)show({rows,stats});})
      .catch(e=>{if(!stale)fail(explain(e));});
    return ()=>{stale=true;};
  },[tick,selected]);
  useEffect(()=>{
    if(selected&&!pending)return;
    const timer=setInterval(()=>{if(!document.hidden)refresh(x=>x+1);},pending?3000:30000);
    return ()=>clearInterval(timer);
  },[selected,pending]);
  const update=(key:string,value:string)=>{
    const p=new URLSearchParams(params);
    if(value)p.set(key,value);else p.delete(key);
    set(p,{replace:key==="q"});
  };
  const retry=<button onClick={()=>refresh(x=>x+1)}><RefreshCw/> {t("Refresh")}</button>;
  if(error)return <div className="box"><p role="alert">{t(error)}</p>{retry}</div>;
  if(!overview)return <p role="status">{t("Loading components…")}</p>;
  const {rows,stats}=overview;
  if(selected){
    const row=rows.find(r=>id?r.id===id:r.reader_id===reader);
    const back=new URLSearchParams(params);
    back.delete("id");back.delete("reader");
    return <section className="cp">
      <Link to={"/components?"+back}><ArrowLeft/> {t("All components")}</Link>
      {row?<Detail key={row.id} row={row} period={session.period_id} reload={()=>refresh(x=>x+1)}/>:
        <p role="alert">{t("Component unavailable.")}</p>}
    </section>;
  }
  const visible=rows.filter(r=>(!filter||(filter==="disabled"?!r.active:r.active&&(filter==="stale"?r.stale:state(r)===filter)))&&
    [r.reader_name??t(nameOf(r)),nameOf(r),r.code,r.source,r.kind,r.release].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="cp" data-components="">
    <div className="cpLine"><div><SectionTitle area="components">{t("Components")}</SectionTitle><p>{t("Availability, readiness and resource measurements")}</p></div>{retry}</div>
    <Summary stats={stats}/>
    <Capacity stats={stats}/>
    {rows.some(r=>r.control)&&<section className="box cpLine">
      <h2><Server/>{t("Service maintenance")}</h2>
      <div className="cpActions">{rows.filter(r=>r.control).map(row=>
        <Link className="button" key={row.id} to={"?id="+row.id}>{t(row.control==="restart_worker"?"Restart worker":"Reconnect broker")}</Link>)}</div>
    </section>}
    <section className="box cpTable">
      <div className="cpLine"><h2><Layers3/> {t("Registry")} <small>{visible.length} {t("of")} {rows.length}</small></h2>
        <div className="cpActions">
          <label className="cpSearch"><Search/><input aria-label={t("Search components")} value={search} placeholder={t("Name, source or release")} onChange={e=>{type(e.target.value);update("q",e.target.value);}}/></label>
          <select aria-label={t("Filter status")} value={filter} onChange={e=>update("status",e.target.value)}>
            <option value="">{t("All states")}</option>
            {["ready","degraded","unavailable","unknown","stale","disabled"].map(k=><option key={k} value={k}>{k==="stale"?t("Stale or missing"):t(label(k))}</option>)}
          </select>
        </div>
      </div>
      <Paged rows={visible}>{pageRows=><div className="cpScroll"><table className="k-table"><thead><tr><th>{t("Component")}</th><th>{t("Availability")}</th><th>{t("Readiness")}</th><th>{t("Last sample")}</th><th>{t("Release")}</th><th>{t("Contract")}</th><th>{t("Linked")}</th><th/></tr></thead>
        <tbody>{pageRows.map(r=>{
          const p=new URLSearchParams(params);p.set("id",r.id);
          const Icon=r.kind==="broker"?Server:r.kind==="worker"?Cpu:r.source==="nmap"?FileCode2:FileJson2;
          return <tr key={r.id} data-source={r.source??r.kind} data-enabled={r.active}>
            <td><Link to={"?"+p}><i><Icon/></i><span>{r.reader_name??t(nameOf(r))}<small>{r.source?.toUpperCase()} {t(label(r.kind))}</small></span></Link></td>
            <td data-label="Availability">{r.active?t("Enabled"):t("Disabled")}</td>
            <td data-label="Readiness"><Status row={r}/></td>
            <td data-label="Last sample"><span>{r.measured_at?time(r.measured_at):t("No measurement")}{r.stale&&r.measured_at&&<small>{t("Stale · last")} {t(label(r.readiness))}</small>}</span></td>
            <td data-label="Release">{r.release}</td><td data-label="Contract">v{r.contract_version}</td>
            <td data-label="Linked operations">{r.linked??"—"}</td>
            <td><Link to={"?"+p} aria-label={t("Inspect")+" "+(r.reader_name??t(nameOf(r)))}><ChevronRight/></Link></td></tr>;
        })}</tbody></table></div>}</Paged>
      {!visible.length&&<p>{t("No matching components.")} <Link to="/components" onClick={()=>type("")}>{t("Clear filters")}</Link></p>}
      <p>{t("Reader checks validate the local contract and sample format. Stale or missing samples show as unknown. Refreshes every 30 seconds.")}</p>
    </section>
  </section>;
}
