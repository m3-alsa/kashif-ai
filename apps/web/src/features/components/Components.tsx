import {useEffect,useState} from "react";
import {Link,useNavigationType,useSearchParams} from "react-router";
import {Activity,ArrowLeft,ChevronRight,Cpu,FileCode2,FileJson2,Layers3,RefreshCw,Search,Server} from "lucide-react";
import type {Component,Diagnostics,Session} from "../../../../../docs/api/contracts";
import {api,explain} from "../access/api";
import {label,pages,time} from "../readers/library";
import {Detail} from "./Detail";
import {nameOf,state,Status} from "./Status";
import "./components.css";

type Overview={rows:Component[];stats:Diagnostics};

function Capacity({stats:s}:{stats:Diagnostics}){
  const mode=s.admission??"unknown";
  return <section className="cpCapacity" aria-label="Worker host resources" data-pressure={mode}>
    <div><strong><Cpu/> Worker host</strong><small>{s.sampled_at?time(s.sampled_at):"Waiting for a sample"}</small></div>
    {([["CPU",s.host_cpu],["Memory",s.host_memory]] as const).map(([title,n])=>
      <div key={title}><small>{title}</small><strong>{n==null?"Unavailable":n.toFixed(1)+"%"}</strong>
        {n!=null&&<meter aria-label={title} min={0} max={100} high={90} low={75} optimum={25} value={n}/>}</div>)}
    <div><small>Evidence disk free</small><strong>{s.free_bytes==null?"Unavailable":(s.free_bytes/2**30).toFixed(2)+" GiB"}</strong></div>
    <div><small>Oldest ready job</small><strong>{s.wait_seconds==null?"—":s.wait_seconds+" s"}</strong></div>
    <div role="status"><strong>{({normal:"Normal",limited:"Limited",paused:"Paused",unknown:"No fresh reading"})[mode]}</strong>
      <small>{({normal:"Normal processing cadence",limited:"Heavy work checked every 5 s",paused:"New heavy work held",unknown:"Check the worker and refresh"})[mode]}</small>
    </div>
  </section>;
}

function Summary({stats:s}:{stats:Diagnostics}){
  return <div className="cpSummary">
    <div><span><Activity/> Workflow snapshot</span><small>{time(s.measured_at)}</small></div>
    {([["Queued jobs",s.pending],["Expired leases",s.stale_leases],["Unconfirmed events",s.unconfirmed],
      ["Committed effects",s.committed_effects]] as const).map(([title,n])=>
      <div key={title}><small>{title}</small><strong>{n.toLocaleString()}</strong></div>)}
  </div>;
}

export function Components({session}:{session:Session}){
  const [params,set]=useSearchParams();
  const [overview,show]=useState<Overview>(),[error,fail]=useState(""),[tick,refresh]=useState(0);
  const id=params.get("id"),reader=params.get("reader"),filter=params.get("status")??"",q=params.get("q")??"";
  const selected=id||reader;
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
    if(selected)return;
    const timer=setInterval(()=>{if(!document.hidden)refresh(x=>x+1);},30000);
    return ()=>clearInterval(timer);
  },[selected]);
  const update=(key:string,value:string)=>{
    const p=new URLSearchParams(params);
    if(value)p.set(key,value);else p.delete(key);
    set(p,{replace:key==="q"});
  };
  const retry=<button onClick={()=>refresh(x=>x+1)}><RefreshCw/> Refresh</button>;
  if(error)return <div className="box"><p role="alert">{error}</p>{retry}</div>;
  if(!overview)return <p role="status">Loading components…</p>;
  const {rows,stats}=overview;
  if(selected){
    const row=rows.find(r=>id?r.id===id:r.reader_id===reader);
    const back=new URLSearchParams(params);
    back.delete("id");back.delete("reader");
    return <section className="cp">
      <Link to={"/components?"+back}><ArrowLeft/> All components</Link>
      {row?<Detail key={row.id} row={row} period={session.period_id} reload={()=>refresh(x=>x+1)}/>:
        <p role="alert">Component unavailable.</p>}
    </section>;
  }
  const visible=rows.filter(r=>(!filter||(filter==="disabled"?!r.active:filter==="stale"?r.stale:state(r)===filter))&&
    [nameOf(r),r.code,r.source,r.kind,r.release].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="cp" data-components="">
    <div className="cpLine"><div><h1>Components</h1><p>Availability, readiness and resource measurements</p></div>{retry}</div>
    <Summary stats={stats}/>
    <Capacity stats={stats}/>
    <section className="box cpTable">
      <div className="cpLine"><h2><Layers3/> Registry <small>{visible.length} of {rows.length}</small></h2>
        <div className="cpActions">
          <label className="cpSearch"><Search/><input aria-label="Search components" value={search} placeholder="Name, source or release" onChange={e=>{type(e.target.value);update("q",e.target.value);}}/></label>
          <select aria-label="Filter status" value={filter} onChange={e=>update("status",e.target.value)}>
            <option value="">All states</option>
            {["ready","degraded","unavailable","unknown","stale","disabled"].map(k=><option key={k} value={k}>{k==="stale"?"Stale or missing":label(k)}</option>)}
          </select>
        </div>
      </div>
      <div className="cpScroll"><table><thead><tr><th>Component</th><th>Availability</th><th>Readiness</th><th>Last sample</th><th>Release</th><th>Contract</th><th>Linked</th><th/></tr></thead>
        <tbody>{visible.map(r=>{
          const p=new URLSearchParams(params);p.set("id",r.id);
          const Icon=r.kind==="broker"?Server:r.kind==="worker"?Cpu:r.source==="nmap"?FileCode2:FileJson2;
          return <tr key={r.id} data-source={r.source??r.kind} data-enabled={r.active}>
            <td><Link to={"?"+p}><i><Icon/></i><span>{nameOf(r)}<small>{r.source?.toUpperCase()} {label(r.kind)}</small></span></Link></td>
            <td data-label="Availability">{r.active?"Enabled":"Disabled"}</td>
            <td data-label="Readiness"><Status row={r}/></td>
            <td data-label="Last sample"><span>{time(r.measured_at)}{r.stale&&r.measured_at&&<small>Stale · last {r.readiness}</small>}</span></td>
            <td data-label="Release">{r.release}</td><td data-label="Contract">v{r.contract_version}</td>
            <td data-label="Linked operations">{r.linked??"—"}</td>
            <td><Link to={"?"+p} aria-label={"Inspect "+nameOf(r)}><ChevronRight/></Link></td></tr>;
        })}</tbody></table></div>
      {!visible.length&&<p>No matching components. <Link to="/components" onClick={()=>type("")}>Clear filters</Link></p>}
      <p>Reader checks validate the local contract and sample format. Stale or missing samples show as unknown. Refreshes every 30 seconds.</p>
    </section>
  </section>;
}
