import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Activity,ArrowLeft,ArrowUpDown,CheckCircle2,ChevronRight,ClipboardList,FileCode2,FileJson2,
  FlaskConical,History,Layers3,Pause,Play,RefreshCw,Search,Square,TriangleAlert,Workflow} from "lucide-react";
import type {Attempt,Delta,Session} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {policies} from "../composer/data";
import {available,captions,group,groups,intent,name,reason,stamp,terminal,title,type Intent,type Row,type Run} from "./data";
import {Control} from "./Control";
import {useJob} from "../live/channel";
import {FollowLink} from "../workspace/FollowLink";
import {readingLink} from "../workspace/navigation";
import type {Board as Snapshot,Item} from "../workspace/data";
import "./monitor.css";

export function Monitor({session}:{session:Session}){
  const [params]=useSearchParams();
  return <Board key={JSON.stringify(["case","period","task"].map(key=>params.get(key)))} id={params.get("task")??""} caseId={params.get("case")??""}
    period={params.get("period")??""} analyst={session.user.role==="analyst"}/>;
}

type Route={id:string;caseId:string;period:string;analyst:boolean};
function Board({id,period,caseId,analyst}:Route){
  const [run,set]=useState<Run>();
  const [hidden,mask]=useState(false);
  const [error,fail]=useState("");
  const [generation,reload]=useState(0);
  const [notice,notify]=useState("");
  const [request,ask]=useState<Intent>();
  const [params,go]=useSearchParams();
  const selected=params.get("operation"),filter=params.get("status")||"all";
  const [search,find]=useState(params.get("q")??"");
  const reverse=params.get("dir")==="down";
  function change(fields:Record<string,string>){
    const next=new URLSearchParams(params);
    for(const [key,value] of Object.entries(fields))if(value)next.set(key,value);else next.delete(key);
    if("q" in fields)find(fields.q);
    go(next,{replace:true,preventScrollReset:true});
  }
  const [tab,open]=useState("Operations");
  const gap=useJob(run?.job_id,period,run?.last_seq);
  useEffect(()=>{
    let serial=0,timer:number;
    async function refresh(){
      const call=++serial;
      clearTimeout(timer);
      if(document.hidden){mask(true);return;}
      try{
        const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
        if(![id,period,caseId].every(v=>uuid.test(v)))throw Error("Invalid link");
        const snap=await api<Run>("tasks/"+id+"/monitor",{period});
        if(call!==serial)return;
        if(snap.engagement_id!==caseId)throw Error("Wrong engagement");
        set(previous=>previous&&previous.last_seq>snap.last_seq?previous:snap);
        mask(false);fail("");
        timer=window.setTimeout(refresh,terminal.includes(snap.state)?10000:1300);
      }catch(e){
        if(call!==serial)return;
        set(undefined);ask(undefined);mask(false);
        fail(e instanceof Fault?"Access changed or task unavailable.":"Could not verify the latest status.");
      }
    }
    let delayed:number;
    const update=()=>{clearTimeout(delayed);delayed=window.setTimeout(refresh,80);};
    const guard=()=>{set(undefined);ask(undefined);void refresh();};
    void refresh();
    window.addEventListener("live-operations",update);
    window.addEventListener("live-revoked",guard);
    window.addEventListener("offline",guard);
    window.addEventListener("online",guard);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{++serial;clearTimeout(timer);clearTimeout(delayed);
      window.removeEventListener("live-operations",update);
      window.removeEventListener("live-revoked",guard);
      window.removeEventListener("offline",guard);
      window.removeEventListener("online",guard);
      document.removeEventListener("visibilitychange",refresh);};
  },[id,caseId,period,generation]);
  if(error)return <div className="box"><p role="alert">{error}</p>
    <button onClick={()=>{fail("");reload(g=>g+1);}}>Retry</button><Link to="/engagements">Engagements</Link></div>;
  if(!run||hidden)return <p role="status">Checking task access…</p>;
  const rows=run.rows.filter(r=>(filter==="all"||group(r)===filter)&&
    [name(r),r.state,reason(r,run),"#"+r.position].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  if(reverse)rows.reverse();
  const row=rows.find(r=>r.id===selected)??rows[0];
  const finished=terminal.includes(run.state);
  const actions=(target?:Row)=>analyst&&available(run,target).map(action=>
    <button key={action} data-action={action} className={action==="cancel"?"danger":action==="resume"?"primary":""}
      onClick={()=>ask(intent(run,action,target))}>
      {action==="pause"?<Pause/>:action==="resume"?<Play/>:action==="cancel"?<Square/>:<RefreshCw/>}
      {captions[action]}{action==="cancel"?(target?" row":" task"):""}</button>);
  return <section className="monitor" data-monitor={run.state}>
    <div className="mLine"><Link to={"/composer?case="+caseId+"&period="+period}><ArrowLeft/> Staged tasks</Link>
      <Link className="button" data-workspace to={"/workspace?case="+caseId+"&period="+period+"&task="+id}>Operations workspace</Link>
      <span className="mSample">{run.scenario==="evidence"?"Saved evidence":<><FlaskConical/> Training run · {title(run.scenario)}</>}</span></div>
    <div className="mLine mTitle"><div><h1><small>#{run.number}</small> {run.name}</h1>
      <div className="mMeta"><strong data-state={run.state}>{title(run.state)}</strong>
        <span>{policies[run.policy]}</span><span>{finished?"Final state":"Auto refresh"} · Event {run.last_seq}</span></div></div>
      <div className="mActions"><button aria-label="Refresh task" onClick={()=>reload(g=>g+1)}><RefreshCw/></button>{actions()}</div>
    </div>
    {gap&&<p role="status">History gap · Recovered from a current job snapshot.</p>}
    {notice&&<p role="status">{notice} <button onClick={()=>notify("")}>Dismiss</button></p>}
    {run.last_reason==="authority_or_reader"&&<div className="mGap"><TriangleAlert/>Check assignment and reader availability before resuming.</div>}
    {(run.state==="pausing"||run.state==="cancelling")&&<p role="status">Waiting for a safe checkpoint. Completed blocks will be retained.</p>}
    {run.rows.some(r=>group(r)==="gaps")&&<div className="mGap"><TriangleAlert/> Coverage is incomplete. Review partial, cancelled and skipped rows.</div>}
    <div className="mMetrics">{groups.map(([key,label])=><button key={key} className={key}
      aria-pressed={tab==="Operations"&&filter===key} onClick={()=>{change({status:key,q:""});open("Operations");}}>
      <b>{run.rows.filter(r=>key==="all"||group(r)===key).length}</b>{label}</button>)}</div>
    <div className="mTabs">{[["Operations",Layers3],["Decisions",History],["Events",Activity]].map(([text,Icon])=>
      <button key={String(text)} aria-pressed={tab===text} onClick={()=>open(String(text))}>
        <Icon/> {String(text)}</button>)}</div>
    {tab==="Operations"?<div className="mLayout">
      <div className="mCard">
        <div className="mHeading"><h2><Workflow/> Operations <small>{rows.length} of {run.rows.length}</small></h2>
          <label className="mFind"><Search/><input type="search" placeholder="Search operations" aria-label="Search operations"
            value={search} onChange={e=>change({q:e.target.value})}/></label></div>
        {!rows.length?<div className="mEmpty">No matching operations.
          <button onClick={()=>change({status:"",q:""})}>Clear filters</button></div>:
        <div className="mScroll"><table><thead><tr><th><button onClick={()=>change({dir:reverse?"":"down"})}>Operation <ArrowUpDown/></button></th>
          <th>Status</th><th>{run.scenario==="evidence"?"Files":"Sample blocks"}</th><th>Depends on</th><th/></tr></thead>
          <tbody>{rows.map(r=><tr key={r.id} data-position={r.position} aria-selected={r===row} onClick={()=>change({operation:r.id})}>
            <td><button className="mSelect" aria-pressed={r===row}>{r.source==="nmap"?<FileCode2/>:<FileJson2/>}
              <span>#{r.position} · {name(r)}</span></button></td>
            <td><span className={"mPill "+group(r)}>{r.reason==="unknown"?"Unknown":title(r.state)}</span>
              {r.reason&&<small>{reason(r,run)}</small>}</td>
            <td>{r.total?<><progress max={r.total} value={r.done}/><small>{r.done} / {r.total}</small></>:"—"}</td>
            <td>{r.parents.map(p=>"#"+run.rows.find(o=>o.id===p)?.position).join(", ")||"Independent"}</td>
            <td><ChevronRight/></td></tr>)}</tbody></table></div>}
      </div>
      {row&&<aside className="mCard" data-details={row.position}>
        <div className="mHeading"><h2><ClipboardList/> Operation #{row.position}</h2>
          <span className={"mPill "+group(row)}>{title(row.state)}</span></div>
        <div className="mBody"><strong>{name(row)}</strong>
          <p>{reason(row,run)||(run.scenario==="evidence"?"Saved file":"Sample blocks committed")}{row.total?" · "+row.done+" / "+row.total:""}</p>
          <div className="mActions">{actions(row)}</div>
          <h3>Attempts</h3>
          <Attempts key={row.id+":"+generation} row={row} period={period} run={run}/>
        </div>
      </aside>}
    </div>:tab==="Decisions"?<div className="mCard"><div className="mHeading"><h2>Last 30 decisions</h2></div>
      {!run.decisions.length&&<p className="mEmpty">No interventions recorded.</p>}
      {run.decisions.map(d=><div className="mLog" key={d.id}><time>{stamp(d.at)}</time>
        <strong>{title(d.action)} · {d.operation_id?"#"+run.rows.find(r=>r.id===d.operation_id)?.position:"Task"}</strong>
        <span><bdi>{d.actor}</bdi> · <bdi>{d.reason}</bdi></span></div>)}</div>:
      <Events run={run} period={period}/>}
    {request&&<Control request={request} run={run} period={period} close={msg=>{
      ask(undefined);if(msg)notify(msg);reload(g=>g+1);
    }}/>}
  </section>;
}

function Attempts({row,period,run}:{row:Row;period:string;run:Run}){
  const [history,set]=useState<{items:Omit<Attempt,"previous_id">[];operation?:Item}>();
  const [failed,fail]=useState(false);
  const {engagement_id:id,scenario,id:task}=run;
  useEffect(()=>{
    let stale=false;
    // The attempt list alone has no receipt or reading IDs. Resolve the
    // complete evidence history in one authorized snapshot, never by position.
    async function load(){
      if(scenario!=="evidence")return api<{items:Attempt[]}>("operations/"+row.id+"/attempts?limit=100",{period});
      const board=await api<Snapshot>("engagements/"+id+"/workspace",{period});
      const operation=board.rows.find(o=>o.id===row.id&&o.task_id===task&&!o.sample);
      if(board.id!==id||board.period_id!==period||!operation)throw Error();
      return {operation,items:operation.attempts.map(a=>({...a,started_at:a.started,ended_at:a.ended}))};
    }
    load().then(d=>{if(!stale){set(d);fail(false);}}).catch(()=>{if(!stale){set(undefined);fail(true);}});
    return ()=>{stale=true;};
  },[row.id,row.state,row.reason,period,scenario,id,task]);
  if(failed)return <p role="alert">Attempt history unavailable. Refresh the task to check access.</p>;
  if(!history)return <p>Checking attempt history…</p>;
  const {items,operation}=history;
  return items.length?<>{items.map(a=>{
    const reading=operation&&readingLink({id,period_id:period},operation,a.id);
    const link="/workspace?"+new URLSearchParams({case:id,period,task,panes:row.id+".status."+a.id,inspect:"1"});
    return <div key={a.id} className="mAttempt">
    {a.outcome==="completed"?<CheckCircle2/>:a.outcome!=="running"?<TriangleAlert/>:
      row.state==="paused"?<Pause/>:<Activity/>}
    <div><strong>#{a.number} · {a.outcome==="running"?title(row.state):title(a.outcome)}</strong>
      <small>{a.ended_at?stamp(a.started_at)+" – "+stamp(a.ended_at):"Started "+stamp(a.started_at)}</small>
      {a.reason&&<p>{a.reason}</p>}
      <div className="mActions">
        <FollowLink id={"monitor-attempt-"+a.id} data-attempt-link to={link}>Attempt details</FollowLink>
        {reading&&<FollowLink id={"monitor-reading-"+a.id} data-monitor-reading to={reading}>Inspect reading</FollowLink>}
      </div></div></div>;
  })}</>:<p>No attempts yet.</p>;
}

function Events({run,period}:{run:Run;period:string}){
  const [delta,set]=useState<Delta>();
  useEffect(()=>{
    let stale=false;
    api<Delta>("jobs/"+run.job_id+"/events?after="+Math.max(0,run.last_seq-50),{period})
      .then(d=>{if(!stale)set(d);}).catch(()=>{if(!stale)set(undefined);});
    return ()=>{stale=true;};
  },[run.job_id,run.last_seq,period]);
  return <div className="mCard"><div className="mHeading"><h2>Latest 50 job events</h2></div>
    {!delta?<p className="mEmpty">Checking job events…</p>:delta.mode==="snapshot"?<p className="mEmpty">History unavailable. Current state · {delta.snapshot?.state}</p>:
      delta?.events.slice().reverse().map(e=><div key={e.event_id} className="mLog"><time>{stamp(e.occurred_at)}</time>
        <strong>#{e.sequence} · {title(e.data.reason_code??e.category)}</strong><span>{title(e.data.state)}</span></div>)}
  </div>;
}
