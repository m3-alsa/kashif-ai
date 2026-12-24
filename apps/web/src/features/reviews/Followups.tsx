import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ClipboardList,Search} from "lucide-react";
import type {Account,Cycle,Session} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {ProofPanel} from "./ProofPanel";
import {Deadline,RiskPanel,Timeline} from "./RiskPanel";
import {Assign,type Send} from "./Handover";
import {useLeaveGuard} from "./ReviewPanel";

export function Followups({session}:{session:Session}){
  const [params]=useSearchParams(),id=params.get("cycle"),pin=params.get("period");
  const tabs=["Responsibility","Deadline","Risk","Proof","History"];
  const tab=tabs.find(t=>t===params.get("tab"))??tabs[0];
  useEffect(()=>{mark(false);say("");},[id,pin,tab]);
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
  const filtered=list.filter(c=>[c.title,c.state,c.risk_status,c.finding_id].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  const send:Send=async(route,version,body,message)=>{
    if(!current||busy)return;
    wait(true);
    const signature=JSON.stringify([current.period_id,route,version,body]);
    if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
    try{
      await api(route,{method:"POST",body,period:current.period_id,key:key.current.id,version});
      key.current={signature:"",id:""};
      say(message);mark(false);reload(t=>t+1);
    }catch(e){
      if(e instanceof Fault)key.current={signature:"",id:""};
      say(e instanceof Fault?"Not saved. Check dates, overlaps, evidence and authorization. Discard edits to refresh.":"Response interrupted. Retry without editing to check the same request.");
    }finally{wait(false);}
  };
  const props={send,busy,role:session.user.role};
  return <section className="rvDesk fu">
    <div className="rvBar"><ClipboardList/><h1>Follow-ups</h1><span>{filtered.length} of {list.length} cycles</span>
      <Search style={{marginLeft:"auto"}}/><input aria-label="Search follow-ups" type="search" value={q} onChange={e=>search(e.target.value)} placeholder="Title, status or ID"/>
      <button disabled={busy||dirty} onClick={()=>reload(t=>t+1)}>Refresh</button></div>
    <div className="rvGrid">
      <article className="rvCard">
        <h2>{manager?"Client follow-ups":"My assignments"}</h2>
        <nav aria-label="Follow-up cycles" className="rvScroll">
          {filtered.map(c=><Link key={c.id} to={"?"+new URLSearchParams({cycle:c.id,period:c.period_id})}
              aria-current={c.id===current?.id?"page":undefined}>
            <span>{c.title??c.finding_id}<small>#{c.number} · {c.finding_id.slice(0,8)} · Due {stamp(c.current_due)}</small></span>
            <span className="fuState"><b>{c.state.replaceAll("_"," ")}</b>
              <small data-acceptance={c.risk_status??"none"}>Risk · {c.risk_status??"none"}</small></span></Link>)}
          {!filtered.length&&<p>{q?"No match.":manager?"Open Reports → Delivery & closure for an issued edition.":"No active follow-up assignments."}</p>}
        </nav>
      </article>
      <article className="rvCard" onChange={()=>mark(true)}>
        <h2>{current?.title??"Follow-up details"}</h2>
        {current&&<div className="fuTabs">{tabs.map(t=><Link key={t} aria-current={t===tab?"page":undefined}
          to={"?"+new URLSearchParams({cycle:current.id,period:current.period_id,tab:t})}>{t}</Link>)}
          {dirty&&<button disabled={busy} onClick={()=>{mark(false);say("");reload(t=>t+1);}}>Discard</button>}</div>}
        <div className="rvScroll rvEdit" key={tab}>
          {notice&&<p role="status">{notice}</p>}
          {!current?<p>{id?"This link is no longer available. Choose a current assignment.":"Select a cycle to view its due date and responsibilities."}</p>:<>
            {tab==="Deadline"?<Deadline cycle={current} {...props}/>:
              tab==="Risk"?<RiskPanel cycle={current} {...props}/>:
              tab==="Proof"?<ProofPanel cycle={current} {...props}/>:
              tab==="History"?<Timeline cycle={current}/>:
              manager?<Assign id={current.id} period={period} busy={busy} people={people} send={send}/>:<>
                <p>Cycle {current.number} · Due {stamp(current.current_due)}</p>
                <p>Owner · {current.owner_assigned?"Assigned":"Missing"} &nbsp; Reviewer · {current.reviewer_assigned?"Assigned":"Missing"}</p>
                <p>Your follow-up period is independent of the assessment archive.</p>
              </>}
          </>}
        </div>
      </article>
    </div>
  </section>;
}
