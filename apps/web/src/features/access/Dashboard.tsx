import {RowLimit,rowLimit} from "../tables/Paging";
import {cursorPage} from "../tables/cursor";
import {AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid} from "recharts";
import {Fragment,useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Sparkles,ShieldAlert,Activity,ArrowRight,ArrowUpRight,BriefcaseBusiness,CheckCircle2,CircleDashed,ClipboardList,
  FilePenLine,Layers3,Plus,RefreshCw,ShieldCheck} from "lucide-react";
import type {Dashboard as Summary,EngagementPage,Session,Summary as Totals} from "../../../../../docs/api/contracts";
import {api} from "./api";
import {useText} from "../../locale";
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
  const t=useText();
  const role=session.user.role;
  const [expanded,show]=useState("");
  const [query,set]=useSearchParams();
  const status=groups.find(([key])=>key===query.get("status"))?.[0]??"total";
  const cursor=query.get("cursor")??"";
  const caseCursor=query.get("engagements")??"";
  const caseSize=query.has("caseSize")?rowLimit(query.get("caseSize")):5;
  const taskSize=query.has("taskSize")?rowLimit(query.get("taskSize")):8;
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
          cursorPage(caseSize,caseCursor,(limit,after)=>api<EngagementPage>("engagements?limit="+limit+
            (after?"&cursor="+encodeURIComponent(after):"")),()=>key===generation),
          cursorPage(taskSize,cursor,(limit,after)=>api<Summary>("dashboard?limit="+limit+"&status="+(status==="total"?"all":status)+
            (after?"&cursor="+encodeURIComponent(after):"")),()=>key===generation)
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
  },[status,cursor,caseCursor,cycle,caseSize,taskSize]);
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
      <div><div className="roleLine"><b><Sparkles/>{t(role)}</b>
        {at&&<small>{t("Updated")} <bdi>{at.toLocaleTimeString(document.documentElement.lang==="ar"?"ar-EG":"en-GB")}</bdi></small>}</div>
        <h1>{t(title)}</h1><p>{t(caption)}</p></div>
      <div className="homeUpdate">
        <button aria-label={t("Refresh dashboard")} onClick={()=>retry(v=>v+1)}><RefreshCw/>{t("Refresh")}</button></div>
    </div>
    {failed?<div className="box"><p role="alert">{t("Could not refresh your work. Check the connection and current assignment.")}</p>
      <button onClick={()=>{set({});retry(v=>v+1);}}>{t("Reload first page")}</button></div>:
      !cases||!work?<p role="status">{t("Checking current assignments…")}</p>:<>
      <div className="homeOverview">
      <div className="homeMetrics" aria-label={t("Filter saved-file tasks")}>
        {groups.map(([key,label,Icon])=><button key={key} data-filter={key} aria-pressed={status===key}
          onClick={()=>update({status:key==="total"?"":key,cursor:""})}>
          <Icon/>{work.counts.total>0&&<small dir="ltr">{Math.round(work.counts[key]*100/work.counts.total)}%</small>}
          <strong>{work.counts[key]}</strong><span>{t(label)}</span>
        </button>)}
      </div>
      {/* The labelled filters already expose every count to screen readers. */}
      <div className="homeDistribution" aria-hidden="true">
        {groups.slice(1).map(([key])=><span key={key} data-band={key}
          style={{flexGrow:work.counts[key]}}/>)}
      </div>
      </div>
      <div className="homeSplit">
        <div className="homePanel caseDeck">
          <div className="homeHead"><h2><BriefcaseBusiness/>{manager?t("Engagements"):t("My engagements")} <small>{cases.total}</small></h2>
            <Link to="/engagements">{manager?t("Manage clients"):t("Directory")} <ArrowUpRight/></Link></div>
          {cases.items.length===0&&<div className="homeEmpty"><BriefcaseBusiness/><strong>{t("No engagements available")}</strong>
            <p>{manager?t("Open the directory to add a client and assign a team."):t("Your manager can assign you to an active engagement.")}</p>
            {manager?<Link className="button primary" to="/engagements">{t("Manage clients")} <ArrowRight/></Link>:
              <Link className="button" to="/training">{t("Training lab")} <ArrowRight/></Link>}</div>}
          {cases.items.map(c=>{
            const params=new URLSearchParams({case:c.id,period:c.period_id});
            const key=c.id+":"+c.period_id;
            const start=Date.parse(c.starts_at??""),end=Date.parse(c.ends_at??"");
            const elapsed=end>start?Math.min(100,Math.max(0,Math.round(100*(at!.getTime()-start)/(end-start)))):null;
            return <Fragment key={key}><div className="homeCase">
              <Link data-home-case to={"/engagements?"+params}>
                <small><bdi>{c.client_name}</bdi> · {c.reference}</small><b><bdi>{c.name}</bdi></b>
                <span className="homeMeta"><span data-state={c.status}>{t(c.status)}</span> {c.ends_at?t("Ends")+" "+new Date(c.ends_at).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB",{dateStyle:"medium",timeStyle:"short"}):t("Dates pending")}</span>
                {elapsed!==null&&c.status==="active"&&<small className="caseTime">
                  {t("Time elapsed")} · {elapsed}%<progress aria-label={t("Time elapsed")} max={100} value={elapsed}/>
                </small>}
              </Link>
              {c.status==="active"&&<Link className="button" to={"/findings?"+params}><ShieldAlert/>{t("Findings")}</Link>}
              {c.status==="active"&&<button data-home-summary="" aria-expanded={expanded===key}
                onClick={()=>show(expanded===key?"":key)}>{t("Risk summary")}</button>}
              {role==="analyst"&&c.status==="active"?
                <Link data-home-create className="button primary" to={"/composer?"+params+"&task=new"}><Plus/>{t("New task")}</Link>:
                <Link className="button" to={"/engagements?"+params}>{t("Open")} <ArrowRight/></Link>}
            </div>
            {expanded===key&&c.status==="active"&&<CaseSummary id={c.id} period={c.period_id} role={role} at={at!}/>}
            </Fragment>;
          })}
          {(caseCursor||cases.total>5||cases.next_cursor)&&<div className="homePager">
            <RowLimit initial={5} size={caseSize} onChange={n=>update({engagements:"",caseSize:n===5?"":String(n)})}/>
            {caseCursor&&<button onClick={()=>update({engagements:""})}>{t("First")}</button>}
            {cases.next_cursor&&<button onClick={()=>update({engagements:cases.next_cursor!})}>{t("Next engagements")}</button>}</div>}
          <div className="homeAdmin"><h2><ShieldCheck/>{manager?t("Administration"):t("Resources")}</h2>
            {manager?<><Link to="/components">{t("Component health")} <ArrowUpRight/></Link>
              <Link to="/audit">{t("Audit log")} <ArrowUpRight/></Link>
              <Link to="/accounts">{t("Team accounts")} <ArrowUpRight/></Link></>:
              <><Link to="/integrations">{t("File readers")} <ArrowUpRight/></Link>
              <Link to="/dictionary">{t("Dictionary")} <ArrowUpRight/></Link>
              <Link to="/followups">{t("Follow-ups")} <ArrowUpRight/></Link></>}
          </div>
        </div>
        <TaskActivity tasks={work.items}/>
        <div className="homePanel">
          <div className="homeHead"><h2><ClipboardList/>{t("Recent tasks")} <small>{work.total}</small></h2>
            <span className="homeSource">{t("Training excluded")}</span></div>
          {!work.items.length&&<div className="homeEmpty"><ClipboardList/>
            <strong>{status==="total"?t("No saved-file tasks yet"):t("No matching tasks")}</strong>
            <p>{status!=="total"?t("Choose All tasks to clear the filter."):role==="analyst"?t("Select New task in an active engagement."):t("Tasks appear here after the analyst saves work.")}</p>
          </div>}
          {work.items.map(task=><Link key={task.id} className="homeTask" data-home-task to={(task.state==="draft"?"/composer":"/monitor")+"?"+
            new URLSearchParams({case:task.engagement_id,period:task.period_id,task:task.id})}>
            <code dir="ltr">#{task.number}</code><div><b><bdi>{task.name}</bdi></b><small><bdi>{task.client_name}</bdi> / <bdi>{task.engagement_name}</bdi></small></div>
            <span data-state={task.state}>{t(task.state)}</span><ArrowRight/></Link>)}
          {(cursor||work.total>8||work.next_cursor)&&<div className="homePager">
            <RowLimit initial={8} size={taskSize} onChange={n=>update({cursor:"",taskSize:n===8?"":String(n)})}/>
            {cursor&&<button onClick={()=>update({cursor:""})}>{t("First")}</button>}
            {work.next_cursor&&<button onClick={()=>update({cursor:work.next_cursor!})}>{t("Next tasks")}</button>}</div>}
        </div>
      </div>

    </>}
  </section>;
}

/** Request one expanded assignment only. Its period is part of the owning fragment key.
 * A late response cannot fill the next assignment or replace a missing count with zero. */
function CaseSummary({id,period,role,at}:{id:string;period:string;role:Session["user"]["role"];at:Date}){
  const t=useText();
  const [summary,set]=useState<Totals|null>();
  const params=new URLSearchParams({case:id,period});
  useEffect(()=>{
    let current=true;
    api<Totals>("engagements/"+id+"/summary",{period})
      .then(value=>{if(current)set(value);})
      .catch(()=>{if(current)set(null);});
    return ()=>{current=false;};
  },[id,period,at]);
  if(summary===undefined)return <p className="homeRisk" role="status">{t("Checking evidence…")}</p>;
  if(summary===null)return <p className="homeRisk" role="alert">{t("Unable to verify this engagement.")}</p>;
  return <div className="homeRisk" data-case-totals="">
    {summary.rows===null?<strong>{t("Awaiting readings")}</strong>:<>
      <span><b>{summary.rows}</b> {t("records")}</span>
      <Link to={"/findings?"+params}><b>{summary.unique_findings??"—"}</b> {t("unique")}</Link>
      <Link to={"/findings?"+params+"&verdict=confirmed"}><b>{summary.confirmed??"—"}</b> {t("confirmed")}</Link>
      {summary.partial&&<strong>{t("Partial evidence")}</strong>}
    </>}
    <div className="homeActions">
      <Link to={"/files?"+params} data-home-upload={role==="analyst"?"":undefined}>{role==="analyst"?t("Upload results"):t("Evidence")}</Link>
      <Link to={"/findings?"+params+"&focus=urgent"}>{t("P1 & P2")}</Link>
      {role==="reviewer"&&<Link data-home-review="" to={"/submissions?"+params}>{t("Submissions")}</Link>}
      {role==="manager"&&<Link to={"/reports?"+params}>{t("Reports")}</Link>}
    </div>
  </div>;
}

// The API only returns this page. Group actual creation dates, never interpolate missing days.
function TaskActivity({tasks}:{tasks:Summary["items"]}){
  const t=useText();
  const counts=new Map<string,{day:string;count:number;draft:number;completed:number}>();
  for(const task of tasks){
    const date=new Date(task.created_at);
    if(!Number.isFinite(date.getTime()))continue;
    const day=date.toISOString().slice(0,10);
    const point=counts.get(day)??{day,count:0,draft:0,completed:0};
    point.count++;
    if(task.state==="draft"||task.state==="completed")point[task.state]++;
    counts.set(day,point);
  }
  const rows=Array.from(counts.values()).sort((a,b)=>a.day.localeCompare(b.day));
  return <section className="homePanel taskActivity">
    <div className="trendHeading"><h2><Activity/>{t("Task creation · current page")} <small>UTC</small></h2>
      {rows.length>=2&&<div className="trendLegend">
        <span>{t("Tasks")}</span><span>{t("Drafts")}</span><span>{t("Completed")}</span>
      </div>}</div>
    {rows.length<2?<div className="trendEmpty"><Activity/><p>{t("Not enough dates for a trend")}</p>
      {rows.map(row=><code key={row.day}>{row.day} · {row.count}</code>)}</div>:<>
      <ResponsiveContainer width="100%" height={164}>
        <AreaChart data={rows} margin={{top:12,right:20,left:0,bottom:0}}>
          <defs><linearGradient id="activityFill" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--accent)" stopOpacity=".35"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/>
          </linearGradient></defs>
          <CartesianGrid stroke="var(--rule)" vertical={false} strokeDasharray="4 4"/>
          <XAxis dataKey="day" tickFormatter={day=>day.slice(5)} stroke="var(--muted)" fontSize={11} tickLine={false}/>
          <YAxis allowDecimals={false} width={32} stroke="var(--muted)" fontSize={11} axisLine={false} tickLine={false}/>
          <Tooltip contentStyle={{background:"var(--card)",borderColor:"var(--rule)",borderRadius:10}}/>
          <Area type="monotone" dataKey="count" name={t("Tasks")} stroke="var(--accent)" strokeWidth={2} fill="url(#activityFill)" isAnimationActive={false}/>
          <Area type="monotone" dataKey="draft" name={t("Drafts")} stroke="var(--seriesDraft)" strokeWidth={2} fill="none" isAnimationActive={false}/>
          <Area type="monotone" dataKey="completed" name={t("Completed")} stroke="var(--seriesDone)" strokeWidth={2} fill="none" isAnimationActive={false}/>
        </AreaChart>
      </ResponsiveContainer>
      <details><summary>{t("Tasks")}</summary>{rows.map(row=><p key={row.day}><bdi>{row.day}</bdi> · {row.count} · {t("Drafts")} {row.draft} · {t("Completed")} {row.completed}</p>)}</details>
    </>}
  </section>;
}
