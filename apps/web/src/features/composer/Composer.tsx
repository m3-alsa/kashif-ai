import {useEffect,useState} from "react";
import {Link,useLocation,useSearchParams} from "react-router";
import {ArrowLeft,ArrowRight,Layers3,Plus} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {date} from "../engagements/data";
import {load,origin,policies,type CaseData} from "./data";
import {Editor} from "./Editor";
import "./composer.css";

export function Composer({session}:{session:Session}){
  const [query]=useSearchParams();
  const location=useLocation();
  return <Workspace key={location.key} session={session} query={query}/>;
}

function Workspace({session,query}:{session:Session;query:URLSearchParams}){
  const id=query.get("case")??"",period=query.get("period")??"",selected=query.get("task");
  const [data,set]=useState<CaseData>();
  const [failed,fail]=useState(false);
  const [masked,mask]=useState(false);
  const analyst=session.user.role==="analyst";
  const base="/composer?case="+id+"&period="+period;
  useEffect(()=>{
    let stale=false;
    load(id,period,selected).then(value=>{if(!stale)set(value);}).catch(()=>{if(!stale)fail(true);});
    return ()=>{stale=true;};
  },[id,period,selected]);
  // Preserve unsaved work across healthy session refreshes. Fail closed on a new assignment.
  useEffect(()=>{
    if(!data||failed)return;
    let epoch=0,timer:number;
    const check=async()=>{
      clearTimeout(timer);
      const call=++epoch;
      if(document.hidden){mask(true);return;}
      try{
        await api("engagements/"+id,{period});
        if(call!==epoch)return;
        mask(false);
        timer=window.setTimeout(check,10000);
      }catch(error){
        if(call!==epoch)return;
        // A confirmed assignment denial discards the draft. Keep it inaccessible
        // during outages while the parent independently verifies the login.
        if(error instanceof Fault && [400,403,404].includes(error.status)
            && error.problem.code!=="sign_in_required"){
          fail(true);
          return;
        }
        mask(true);
        timer=window.setTimeout(check,3000);
      }
    };
    document.addEventListener("visibilitychange",check);
    window.addEventListener("online",check);
    void check();
    return ()=>{
      ++epoch;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange",check);
      window.removeEventListener("online",check);
    };
  },[id,period,data,failed]);
  if(failed||selected===""||(selected==="new"&&!analyst))return <section className="box">
    <p role="alert">Task unavailable. Check your current assignment.</p><Link to="/engagements">My engagements</Link></section>;
  if(!data)return <p role="status">Loading tasks…</p>;
  const {job,scope,tasks,task}=data;
  return <>{masked&&<p role="status">Checking access to this task…</p>}
  <section className="composer" hidden={masked} inert={masked}>
    <div className="cBar cBack">
      <Link to={selected?base:"/engagements?case="+id+"&period="+period}><ArrowLeft/> {selected?"All tasks":job.name}</Link>
      <span>{job.client_name} / {job.reference} {selected!=="new"&&<>· {tasks.length} {tasks.length===1?"task":"tasks"}</>}</span>
    </div>
    <div className="cBar">
      {selected&&<Link className="cReturn" to={base}><ArrowLeft/>All tasks</Link>}
      <h1>{task?"Task #"+task.number:selected?"New staged task":"Staged tasks"}</h1>
      {!selected&&<Link className="button" data-workspace to={base.replace("/composer","/workspace")}>Operations workspace</Link>}
      {!selected&&analyst&&<Link className="button primary" data-new-task to={base+"&task=new"}><Plus/> New task</Link>}
      {selected&&<span className="cBadge"><Layers3/> {analyst&&(!task||task.state==="draft")?"Draft editor":"Read only"}</span>}
    </div>
    <div className="cScope"><strong>{job.name}</strong><span>Scope · {scope.limits.join(", ")}</span>
      <span>Excluded · {scope.exclusions.join(", ")||"None"}</span><span>{date(job.starts_at)} – {date(job.ends_at)}</span></div>
    {selected?<Editor data={data} base={base} editable={analyst&&(!task||task.state==="draft")} denied={()=>fail(true)}/>:
    <div className="box">
      {!tasks.length&&<p>No staged tasks yet. {analyst&&"Create a task to organize saved-file operations."}</p>}
      {tasks.map(t=><Link className="cTask" data-task={t.state} key={t.id}
        to={(t.state==="draft"?base:base.replace("/composer","/monitor"))+"&task="+t.id}>
        <strong>#{t.number} · {t.name}</strong><span>{origin(t.rows)} · {t.rows.length} {t.rows.length===1?"operation":"operations"} · {policies[t.policy]}</span>
        <span>{t.state!=="draft"&&"Monitor · "}{t.state} · v{t.version} <ArrowRight/></span>
      </Link>)}
    </div>}
  </section></>;
}
