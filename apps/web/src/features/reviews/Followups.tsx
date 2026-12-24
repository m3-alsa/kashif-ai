import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ClipboardList,Search} from "lucide-react";
import type {Account,Cycle,Session} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {Assign} from "./Handover";
import {useLeaveGuard} from "./ReviewPanel";

export function Followups({session}:{session:Session}){
  const [params]=useSearchParams(),id=params.get("cycle"),pin=params.get("period");
  const manager=session.user.role==="manager",period=session.period_id;
  const [q,search]=useState(""),[tick,reload]=useState(0);
  const [busy,wait]=useState(false),[dirty,mark]=useState(false),[notice,say]=useState("");
  const key=useRef({signature:"",id:""});
  useLeaveGuard(busy,dirty);
  const {value,failed}=useResult(JSON.stringify([tick,id,pin]),async signal=>{
    const list=await all<Cycle>("followups",period,signal);
    const selected=id?list.find(c=>c.id===id&&c.period_id===pin):list[0];
    const current=selected?await api<Cycle>("followups/"+selected.id,{period:selected.period_id}):undefined;
    const people=manager&&current?await all<Account>("accounts",period,signal):[];
    return {list,current,people};
  });
  useEffect(()=>{
    const clear=()=>{mark(false);say("");reload(t=>t+1);};
    window.addEventListener("live-revoked",clear);
    return ()=>window.removeEventListener("live-revoked",clear);
  },[]);
  if(failed)return <p role="alert">Follow-up access unavailable. <button onClick={()=>reload(t=>t+1)}>Retry</button></p>;
  if(!value)return <p role="status">Verifying follow-up access…</p>;
  const {list,current,people}=value;
  const filtered=list.filter(c=>[c.title,c.state,c.finding_id].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  return <section className="rvDesk fu">
    <div className="rvBar"><ClipboardList/><h1>Follow-ups</h1><span>{filtered.length} of {list.length} cycles</span>
      <Search/><input aria-label="Search follow-ups" type="search" value={q} onChange={e=>search(e.target.value)} placeholder="Title, status or ID"/>
      <button disabled={busy||dirty} onClick={()=>reload(t=>t+1)}>Refresh</button></div>
    <div className="rvGrid">
      <article className="rvCard">
        <h2>{manager?"Client follow-ups":"My assignments"}</h2>
        <nav className="rvScroll">
          {filtered.map(c=><Link key={c.id} to={"?"+new URLSearchParams({cycle:c.id,period:c.period_id})}
              aria-current={c.id===current?.id?"page":undefined}>
            <span>{c.title??c.finding_id}<small>#{c.number} · {c.finding_id.slice(0,8)} · Due {stamp(c.current_due)}</small></span>
            <b>{c.state.replaceAll("_"," ")}</b></Link>)}
          {!filtered.length&&<p>{q?"No match.":manager?"Open Reports → Delivery & closure for an issued edition.":"No active follow-up assignments."}</p>}
        </nav>
      </article>
      <article className="rvCard" onChange={()=>mark(true)}>
        <h2>{current?.title??"Follow-up details"}</h2>
        <div className="rvScroll rvEdit">
          {notice&&<p role="status">{notice}</p>}
          {!current?<p>{id?"This link is no longer available. Choose a current assignment.":"Select a cycle to view its due date and responsibilities."}</p>:<>
            <p>Original deadline · {stamp(current.original_due)}<br/>Current deadline · {stamp(current.current_due)}</p>
            <p>Owner · {current.owner_assigned?"Assigned":"Missing"} &nbsp; Reviewer · {current.reviewer_assigned?"Assigned":"Missing"}</p>
            {manager?<Assign id={current.id} period={period} busy={busy} people={people} send={async(route,version,body,message)=>{
              if(busy)return;
              wait(true);
              const signature=JSON.stringify([route,version,body]);
              if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
              try{
                await api(route,{method:"POST",body,period,key:key.current.id,version});
                say(message);mark(false);reload(t=>t+1);
              }catch(e){
                if(e instanceof Fault)key.current={signature:"",id:""};
                say("Assignment not confirmed. Verify scope and current permissions.");
              }finally{wait(false);}
            }}/>:<p>Your follow-up period is independent of the assessment archive.</p>}
          </>}
        </div>
      </article>
    </div>
  </section>;
}
