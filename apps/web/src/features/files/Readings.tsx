import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {BookOpenCheck,CheckCircle2,GitCompare,History,RefreshCw} from "lucide-react";
import type {Comparison,ObservationPage,Reading,Receipt} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {label,time,type Source} from "../readers/library";
import {ReadAction} from "./ReadAction";
import {selectReading} from "../workspace/navigation";
import "./readings.css";

type Props={receipt:Receipt;period:string;analyst:boolean;original:boolean;verified:boolean;
  copying:boolean;lock:(busy:boolean)=>void;refresh:()=>void};
const family:Partial<Record<string,Source>>={"application/xml":"nmap","application/x-ndjson":"nuclei"};

function problem(e:unknown){
  if(e instanceof Fault&&e.problem.code==="invalid_transition")return "Check the working copy, reader availability and publication status.";
  return explain(e);
}

function Review({row,source,period,analyst,refresh}:{row:Reading;source?:Source;period:string;analyst:boolean;refresh:()=>void}){
  const [items,show]=useState<ObservationPage>(),[cursor,move]=useState("");
  const [comp,compare]=useState<Comparison>(),[busy,wait]=useState(false),[error,fail]=useState("");
  const [reason,note]=useState(""),[accept,consent]=useState(false),[start,skip]=useState(0);
  const base="readings/"+row.id;
  const partial=row.state==="partial";
  const heading=useRef<HTMLHeadingElement>(null);
  const [params]=useSearchParams();
  const direct=params.get("reading")===row.id;
  useEffect(()=>{if(direct)heading.current?.focus();},[direct,row.id]);
  useEffect(()=>{
    let closed=false;
    if(row.count){
      api<ObservationPage>(base+"/observations?limit=15"+(cursor?"&cursor="+encodeURIComponent(cursor):""),{period})
        .then(page=>{if(!closed)show(page);}).catch(e=>{if(!closed)fail(problem(e));});
    }
    return ()=>{closed=true;};
  },[base,cursor,period,row.count]);
  async function decide(){
    wait(true);fail("");
    try{
      if(!comp){
        compare(await api<Comparison>(base+"/comparison",{period}));
        skip(0);consent(false);note("");
      }else{
        await api(base+"/apply",{period,method:"POST",key:crypto.randomUUID(),version:comp.context_version,
          body:{comparison_id:comp.comparison_id,accept_partial:partial,...(partial?{reason}:{} )}});
        compare(undefined);refresh();
      }
    }catch(e){compare(undefined);fail(problem(e));}
    finally{wait(false);}
  }
  return <div className="readReview" data-reading-state={row.state} data-reading-id={row.id}>
    <div className="fileBar"><h3 ref={heading} tabIndex={-1}>{label(row.state)} · {row.count??"—"} {row.count===1?"observation":"observations"}</h3>
      {row.applied?<><strong className="readApplied" data-applied=""><CheckCircle2/> Current reading</strong>
          <Link data-assets-link to={"/assets?"+new URLSearchParams({case:params.get("case")??"",period})}>View assets</Link>
          <Link data-findings-link to={"/findings?"+new URLSearchParams({case:params.get("case")??"",period,reading_id:row.id})}>View findings</Link></>:
        !comp&&(partial||row.state==="complete")&&<button data-compare="" disabled={busy} onClick={decide}><GitCompare/> Compare with current</button>}
    </div>
    <small>Reading {row.id.slice(0,8)} · {row.attempt_id?"Attempt "+row.attempt_id.slice(0,8):"Independent reading"} · Context {row.context_id.slice(0,8)} · v{row.context_version} · {row.reader_release} · {time(row.started_at)}</small>
    {partial&&!row.applied&&<p data-partial-notice="">This reading has gaps and has not been applied. An analyst must compare it with the current reading, accept the gaps and record a reason.</p>}
    {error&&<p role="alert">{error}</p>}
    {row.state==="running"&&<p role="status">Waiting for the isolated reader…</p>}
    {row.issues.length>0&&<div className="readIssues">
      <strong>{row.state==="failed"?"Reading blocked":"Partial reading"} · {row.issues.length} {row.issues.length===1?"issue":"issues"}</strong>
      {row.issues.map((issue,i)=>issue.code==="row_limit"?<div key={i}>
        <p>{issue.path==="file"?"This reading exceeded its observation limit.":<><code>{issue.path}</code> · {issue.message}</>} No observations were saved.</p>
        <p>{source==="nmap"?"Each host and each port count separately when services are included. ":""}
          {analyst&&(issue.path==="file"&&source==="nmap"
            ?"Choose Read again above to retry this file with the updated reader. No new upload is needed."
            :"Use smaller reports that preserve all records, then upload them separately.")}</p>
      </div>:<p key={i}><code>{issue.path}</code> · {issue.message}</p>)}
    </div>}
    {comp&&<div className="readCompare" data-comparison="">
      <div className="fileBar"><strong>{comp.differences.length} {comp.differences.length===1?"field change":"field changes"}</strong><small>Expires {time(comp.expires_at)}</small></div>
      {!comp.differences.length&&<p>The observed fields are identical. Selecting this reading still changes the evidence reference.</p>}
      {comp.differences.slice(start,start+12).map((d,i)=><div key={i} className="readDiff">
        <span><strong>{d.field}</strong><small>{d.locator}</small></span>
        <span><small>Current</small><bdi>{d.before??"—"}</bdi></span>
        <span><small>Candidate</small><bdi>{d.after??"—"}</bdi></span>
      </div>)}
      {comp.differences.length>12&&<div className="fileBar">
        <button disabled={!start} onClick={()=>skip(start-12)}>Previous</button>
        <small>{start+1} – {Math.min(start+12,comp.differences.length)}</small>
        <button disabled={start+12>=comp.differences.length} onClick={()=>skip(start+12)}>Next</button></div>}
      {partial&&analyst&&<>
        <label><input type="checkbox" checked={accept} onChange={e=>consent(e.target.checked)}/> I accept the documented gaps</label>
        <textarea aria-label="Reason for accepting gaps" maxLength={4000} value={reason} placeholder="Explain why this partial reading is acceptable" onChange={e=>note(e.target.value)}/>
      </>}
      <div className="fileBar readDecision"><button disabled={busy} onClick={()=>compare(undefined)}>Close comparison</button>
        {analyst&&<button className="primary" data-apply="" disabled={busy||(partial&&(!accept||!reason.trim()))} onClick={decide}>Apply reading</button>}</div>
    </div>}
    {!comp&&items?.items.map(item=><details key={item.id} data-observation="" className="readItem">
      <summary>#{item.ordinal} · {label(item.kind)} <code>{item.locator}</code></summary>
      {item.normalized.map(v=><div key={v.key} className="readField">
        <strong>{v.key}</strong><bdi>{v.value}</bdi><code>{item.field_sources.find(s=>s.key===v.key)?.value}</code>
      </div>)}
    </details>)}
    {!comp&&items&&<div className="fileBar">{cursor&&<button onClick={()=>move("")}>First observations</button>}
      {items.next_cursor&&<button onClick={()=>move(items.next_cursor!)}>Next observations</button>}</div>}
  </div>;
}

export function Readings({receipt,period,analyst,original,verified,copying,lock,refresh}:Props){
  const [params,go]=useSearchParams();
  const [history,set]=useState<Reading[]>();
  const [reopen,open]=useState("");
  const [error,fail]=useState(""),[tick,reload]=useState(0),[pending,track]=useState("");
  const path="receipts/"+receipt.id+"/readings",source=family[receipt.media_type];
  const selected=params.get("reading");
  const row=history&&selectReading(history,params);
  const reread=!!row&&reopen===row.id;
  const invalid=!!history&&!row&&(params.has("reading")||params.has("attempt"));
  const target=(id:string)=>{
    const next=new URLSearchParams(params);
    next.delete("attempt");
    next.set("batch",receipt.batch_id);next.set("receipt",receipt.id);next.set("reading",id);
    return next;
  };
  useEffect(()=>{
    let stale=false,timer=0;
    async function poll(){
      try{
        const results:Reading[]=[];
        let after:string|null=null;
        do{
          const page:{items:Reading[];next_cursor:string|null}=await api(path+"?limit=100"+(after?"&cursor="+encodeURIComponent(after):""),{period});
          results.push(...page.items);after=page.next_cursor;
        }while(after&&!stale);
        if(stale)return;
        set(results);
        const queued=results.find(r=>r.job_id===pending);
        if(queued){
          open("");track("");go(target(queued.id));
        }
        if(results.some(r=>r.state==="running"))timer=window.setTimeout(poll,1400);
      }catch(e){if(!stale){fail(problem(e));set(undefined);}}
    }
    void poll();
    return ()=>{stale=true;clearTimeout(timer);};
  },[path,period,tick,pending,selected]);
  function update(){fail("");reload(n=>n+1);refresh();}
  return <section className="box readPanel" data-readings="">
    <div className="fileBar"><h2><BookOpenCheck/> File readings · #{receipt.number} <bdi>{receipt.original_name}</bdi></h2>
      <div>
        {analyst&&source&&row&&row.state!=="running"&&original&&<button data-reread="" aria-expanded={reread}
          disabled={copying||!!pending} onClick={()=>open(reread?"":row.id)}>
          {reread?"Hide options":"Read again"}</button>}
        <button onClick={update}><RefreshCw/> Reload</button>
      </div>
    </div>
    {error&&<p role="alert">{error}</p>}
    <div hidden={!!row&&!reread}>
    {analyst&&(!source?<p>CSV is stored as evidence only. Upload Nmap XML or Nuclei JSONL to read results.</p>:
      !original?<p role="alert">A verified original is required before reading.</p>:
      <ReadAction key={source+":"+selected} revision={tick} receipt={receipt} source={source} period={period} row={row}
        verified={verified} refresh={refresh} blocked={!history||!!pending||invalid||copying||row?.state==="running"}
        queued={track} lock={lock}/>)}
    </div>
    {invalid?<p role="alert">Reading unavailable for this receipt or attempt.</p>:history&&!history.length&&<p>No readings yet. The original receipt is preserved.</p>}
    {history&&history.length>0&&<div className="readLayout">
      <div className="readHistory"><h3><History/> History · {history.length}</h3>
        {history.map((item,i)=><Link key={item.id} to={"?"+target(item.id)} aria-current={item.id===row?.id?"page":undefined}>
          <strong>#{history.length-i} · {label(item.state)}</strong>
          <small>{item.attempt_id?"Attempt "+item.attempt_id.slice(0,8):"Independent"}</small>
          <small>{time(item.started_at)}</small>{item.applied&&<small className="readApplied">Current</small>}
        </Link>)}
      </div>
      {row&&<Review source={source} key={row.id+row.context_version+row.state} row={row} analyst={analyst} period={period} refresh={update}/>}
    </div>}
  </section>;
}
