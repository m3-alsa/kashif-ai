import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Activity,ArrowRight,ArrowUpRight,BriefcaseBusiness,CheckCircle2,CircleDashed,ClipboardList,
  FilePenLine,Layers3,Plus,RefreshCw,ShieldCheck} from "lucide-react";
import type {Dashboard as Summary,EngagementPage,Session} from "../../../../../docs/api/contracts";
import {api} from "./api";
import {date} from "../engagements/data";
import "./dashboard.css";

const groups=[
  ["total","All tasks",Layers3],["draft","Drafts",FilePenLine],["in_progress","In progress",Activity],
  ["completed","Completed",CheckCircle2],["other","Partial, failed or cancelled",CircleDashed]
] as const;
const roles={
  manager:["Manager overview","Manage clients, authorizations and team assignments."],
  analyst:["Analyst workspace","Open an assigned engagement to start a task or continue work below."],
  reviewer:["Reviewer workspace","Inspect evidence and processing history for your current assignments."]
};

type Snapshot={cases:EngagementPage;work:Summary;at:Date};

/** Discard a stale page on assignment changes. Never fall back to sample numbers. */
export function Dashboard({session}:{session:Session}){
  const role=session.user.role;
  const [query,set]=useSearchParams();
  const status=groups.find(([key])=>key===query.get("status"))?.[0]??"total";
  const cursor=query.get("cursor")??"";
  const caseCursor=query.get("engagements")??"";
  const [cycle,retry]=useState(0);
  const [snapshot,publish]=useState<Snapshot>();
  const [failed,fail]=useState(false);
  useEffect(()=>{
    let generation=0;
    async function load(clear=true){
      const key=++generation;
      if(clear)publish(undefined);
      fail(false);
      if(document.hidden)return;
      try{
        const [cases,work]=await Promise.all([
          api<EngagementPage>("engagements?limit=5"+(caseCursor?"&cursor="+encodeURIComponent(caseCursor):"")),
          api<Summary>("dashboard?limit=8&status="+(status==="total"?"all":status)+(cursor?"&cursor="+encodeURIComponent(cursor):""))
        ]);
        if(key===generation)publish({cases,work,at:new Date()});
      }catch{if(key===generation){publish(undefined);fail(true);}}
    }
    const reset=()=>void load();
    const refresh=()=>void load(false);
    const interval=setInterval(refresh,15000);
    document.addEventListener("visibilitychange",reset);
    window.addEventListener("live-revoked",reset);
    window.addEventListener("live-notifications",reset);
    window.addEventListener("online",reset);
    void load();
    return ()=>{
      generation++;
      clearInterval(interval);
      document.removeEventListener("visibilitychange",reset);
      window.removeEventListener("live-revoked",reset);
      window.removeEventListener("live-notifications",reset);
      window.removeEventListener("online",reset);
    };
  },[status,cursor,caseCursor,cycle]);
  const update=(fields:Record<string,string>)=>{
    const next=new URLSearchParams(query);
    for(const [key,value] of Object.entries(fields))if(value)next.set(key,value);else next.delete(key);
    set(next);
  };
  const {cases,work,at}=snapshot??{};
  const manager=role==="manager";
  const [title,caption]=roles[role];
  return <section className="home" data-dashboard={role}>
    <div className="homeHeading">
      <div><h1>{title}</h1><p>{caption}</p></div>
      <div className="homeUpdate">{at&&<small>Updated {at.toLocaleTimeString("en-GB")}</small>}
        <button aria-label="Refresh dashboard" onClick={()=>retry(v=>v+1)}><RefreshCw/>Refresh</button></div>
    </div>
    {failed?<div className="box"><p role="alert">Could not refresh your work. Check the connection and current assignment.</p>
      <button onClick={()=>{set({});retry(v=>v+1);}}>Reload first page</button></div>:
      !cases||!work?<p role="status">Checking current assignments…</p>:<>
      <div className="homeMetrics" aria-label="Filter saved-file tasks">
        {groups.map(([key,label,Icon])=><button key={key} data-filter={key} aria-pressed={status===key}
          onClick={()=>update({status:key==="total"?"":key,cursor:""})}>
          <Icon/><strong>{work.counts[key]}</strong><span>{label}</span>
        </button>)}
      </div>
      <div className="homeSplit">
        <div className="homePanel">
          <div className="homeHead"><h2><BriefcaseBusiness/>{manager?"Engagements":"My engagements"} <small>{cases.total}</small></h2>
            <Link to="/engagements">{manager?"Manage clients":"Directory"} <ArrowUpRight/></Link></div>
          {cases.items.length===0&&<div className="homeEmpty"><BriefcaseBusiness/><strong>No engagements available</strong>
            <p>{manager?"Open the directory to add a client and assign a team.":"Your manager can assign you to an active engagement."}</p></div>}
          {cases.items.map(c=>{
            const params=new URLSearchParams({case:c.id,period:c.period_id});
            return <div className="homeCase" key={c.id}>
              <Link data-home-case to={"/engagements?"+params}>
                <small><bdi>{c.client_name}</bdi> · {c.reference}</small><b><bdi>{c.name}</bdi></b>
                <span className="homeMeta"><span data-state={c.status}>{c.status}</span> {c.ends_at?"Ends "+date(c.ends_at):"Dates pending"}</span>
              </Link>
              {role==="analyst"&&c.status==="active"?
                <Link data-home-create className="button primary" to={"/composer?"+params+"&task=new"}><Plus/>New task</Link>:
                <Link className="button" to={"/engagements?"+params}>Open <ArrowRight/></Link>}
            </div>;
          })}
          {(caseCursor||cases.next_cursor)&&<div className="homePager">
            {caseCursor&&<button onClick={()=>update({engagements:""})}>First</button>}
            {cases.next_cursor&&<button onClick={()=>update({engagements:cases.next_cursor!})}>Next engagements</button>}</div>}
        </div>
        <div className="homePanel">
          <div className="homeHead"><h2><ClipboardList/>Recent tasks <small>{work.total}</small></h2>
            <span className="homeSource">Training excluded</span></div>
          {!work.items.length&&<div className="homeEmpty"><ClipboardList/>
            <strong>{status==="total"?"No saved-file tasks yet":"No matching tasks"}</strong>
            <p>{status!=="total"?"Choose All tasks to clear the filter.":role==="analyst"?"Select New task in an active engagement.":"Tasks appear here after the analyst saves work."}</p>
          </div>}
          {work.items.map(t=><Link key={t.id} className="homeTask" data-home-task to={(t.state==="draft"?"/composer":"/monitor")+"?"+
            new URLSearchParams({case:t.engagement_id,period:t.period_id,task:t.id})}>
            <div><b>#{t.number} · <bdi>{t.name}</bdi></b><small><bdi>{t.client_name}</bdi> / <bdi>{t.engagement_name}</bdi></small></div>
            <span data-state={t.state}>{t.state}</span><ArrowRight/></Link>)}
          {(cursor||work.next_cursor)&&<div className="homePager">
            {cursor&&<button onClick={()=>update({cursor:""})}>First</button>}
            {work.next_cursor&&<button onClick={()=>update({cursor:work.next_cursor!})}>Next tasks</button>}</div>}
        </div>
      </div>
      {manager&&<div className="homeAdmin"><ShieldCheck/>Administration
        <Link to="/components">Component health <ArrowUpRight/></Link>
        <Link to="/audit">Audit log <ArrowUpRight/></Link>
        <Link to="/accounts">Team accounts <ArrowUpRight/></Link>
      </div>}
    </>}
  </section>;
}
