import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Search} from "lucide-react";
import type {Account,Cycle,Session} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {ProofPanel} from "./ProofPanel";
import {Deadline,RiskPanel,Timeline} from "./RiskPanel";
import {Assign,type Send} from "./Handover";
import {useLeaveGuard} from "./ReviewPanel";

export function Followups({session}:{session:Session}){
  const t=useText();
  const [params]=useSearchParams(),id=params.get("cycle"),pin=params.get("period");
  const tabs=["Responsibility","Deadline","Risk","Proof","History"];
  const tab=tabs.find(t=>t===params.get("tab"))??tabs[0];
  useEffect(()=>{mark(false);say("");},[id,pin,tab]);
  const manager=session.user.role==="manager",period=session.period_id;
  const [state,filter]=useState("");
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
  if(failed)return <p role="alert">{t("Follow-up access unavailable.")} <button onClick={()=>reload(t=>t+1)}>{t("Retry")}</button></p>;
  if(!value)return <p role="status">{t("Verifying follow-up access…")}</p>;
  const {list,current,people}=value;
  const filtered=list.filter(c=>(!state||c.state===state)&&[c.title,c.state,t(c.state.replaceAll("_"," ")),t(c.risk_status??"none"),c.risk_status,c.finding_id].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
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
    <div className="rvBar"><SectionTitle area="followups">{t("Follow-ups")}</SectionTitle><span>{filtered.length} {t("of")} {list.length} {t("cycles")}</span>
      <Search style={{marginInlineStart:"auto"}}/><input aria-label={t("Search follow-ups")} type="search" value={q} onChange={e=>search(e.target.value)} placeholder={t("Title, status or ID")}/>
      <button disabled={busy||dirty} onClick={()=>reload(t=>t+1)}>{t("Refresh")}</button></div>
    <div className="rvGrid">
      <article className="rvCard">
        <h2>{manager?t("Client follow-ups"):t("My assignments")}</h2>
        <select className="cycleFilter" aria-label={t("Filter by state")} value={state} onChange={e=>filter(e.target.value)}>
          <option value="">{t("All states")} · {list.length}</option>
          {Array.from(new Set(list.map(c=>c.state))).map(key=><option key={key} value={key}>{t(key.replaceAll("_"," "))} · {list.filter(c=>c.state===key).length}</option>)}
        </select>
        <nav aria-label={t("Follow-up cycles")} className="rvScroll">
          <Paged rows={filtered} selected={current?.id}>{pageRows=>pageRows.map(c=><Link key={c.id} to={"?"+new URLSearchParams({cycle:c.id,period:c.period_id})}
              aria-current={c.id===current?.id?"page":undefined}>
            <span>{c.title??c.finding_id}<small>#{c.number} · {c.finding_id.slice(0,8)} {t("· Due")} {stamp(c.current_due)}</small></span>
            <span className="fuState"><b>{t(c.state.replaceAll("_"," "))}</b>
              <small data-acceptance={c.risk_status??"none"}>{t("Risk ·")} {t(c.risk_status??"none")}</small></span></Link>)}</Paged>
          {!filtered.length&&<p>{q||state?t("No match."):manager?t("Open Reports → Delivery & closure for an issued edition."):t("No active follow-up assignments.")}</p>}
        </nav>
      </article>
      <article className="rvCard" onChange={()=>mark(true)}>
        <h2>{current?.title??t("Follow-up details")}</h2>
        {current&&<div className="fuTabs">{tabs.map(key=><Link key={key} aria-current={key===tab?"page":undefined}
          to={"?"+new URLSearchParams({cycle:current.id,period:current.period_id,tab:key})}>{t(key)}</Link>)}
          {dirty&&<button disabled={busy} onClick={()=>{mark(false);say("");reload(t=>t+1);}}>{t("Discard")}</button>}</div>}
        <div className="rvScroll rvEdit" key={tab}>
          {notice&&<p role="status">{t(notice)}</p>}
          {!current?<p>{id?t("This link is no longer available. Choose a current assignment."):t("Select a cycle to view its due date and responsibilities.")}</p>:<>
            {tab==="Deadline"?<Deadline cycle={current} {...props}/>:
              tab==="Risk"?<RiskPanel cycle={current} {...props}/>:
              tab==="Proof"?<ProofPanel cycle={current} {...props}/>:
              tab==="History"?<Timeline cycle={current}/>:
              manager?<Assign id={current.id} period={period} busy={busy} people={people} send={send}/>:<>
                <p>{t("Cycle")} {current.number} {t("· Due")} {stamp(current.current_due)}</p>
                <p>{t("Owner ·")} {current.owner_assigned?t("Assigned"):t("Missing")} · {t("Reviewer ·")} {current.reviewer_assigned?t("Assigned"):t("Missing")}</p>
                <p>{t("Your follow-up period is independent of the assessment archive.")}</p>
              </>}
          </>}
        </div>
      </article>
    </div>
  </section>;
}
