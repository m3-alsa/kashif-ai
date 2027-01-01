import {Paged,RowLimit} from "../tables/Paging";
import {cursorPage} from "../tables/cursor";
import {useText,formatCount} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {BookOpenCheck,CheckCircle2,GitCompare,History,RefreshCw} from "lucide-react";
import type {Comparison,ObservationPage,Reading,Receipt} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {readerFor,sourceForRelease,isMapped,label,time,type Source} from "../readers/library";
import {Changes} from "./Changes";
import {ReadAction} from "./ReadAction";
import {selectReading} from "../workspace/navigation";
import "./readings.css";

type Props={preferred?:string;receipt:Receipt;period:string;analyst:boolean;original:boolean;verified:boolean;
  copying:boolean;lock:(busy:boolean)=>void;refresh:()=>void};


function problem(e:unknown){
  if(e instanceof Fault&&e.problem.issues?.some(issue=>issue.code==="projection_mismatch"))
    return "This reading could not be reconciled. Read the original again before applying it.";
  if(e instanceof Fault&&e.problem.code==="invalid_transition")return "Check the working copy, reader availability and publication status.";
  return explain(e);
}

type Page={trail:string[];data:ObservationPage};

/** Keep only one page of evidence. Advance the cursor trail after a successful reply. */
function Observations({base,period}:{base:string;period:string}){
  const t=useText();
  const [page,setPage]=useState<Page>();
  const [target,request]=useState<string[]>([""]);
  const [size,resize]=useState(50);
  const [error,fail]=useState("");
  const [loading,wait]=useState(true);
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let stale=false;
    const cursor=target.at(-1);
    wait(true);fail("");
    cursorPage(size,cursor,(limit,after)=>{
      const query=new URLSearchParams({limit:String(limit)});
      if(after)query.set("cursor",after);
      return api<ObservationPage>(base+"/observations?"+query,{period});
    },()=>!stale).then(data=>{
      if(stale)return;
      setPage({trail:target,data});
      const scroller=panel.current?.closest(".readReview");
      if(scroller)scroller.scrollTop=0;
    }).catch(e=>{
      if(stale)return;
      // Temporary failures may retain the last page. Lost authority must clear it.
      if(e instanceof Fault&&[401,403,404].includes(e.status))setPage(undefined);
      fail(problem(e));
    }).finally(()=>{if(!stale)wait(false);});
    return ()=>{stale=true;};
  },[base,period,target,size]);
  const trail=page?.trail??[""];
  const next=page?.data.next_cursor;
  const start=(trail.length-1)*size;
  return <div className="readObservations" ref={panel} aria-busy={loading}>
    <div className="fileBar readPager">
      <span role="status">{loading?t("Loading observations…"):page&&<>
        <bdi>{start+1}–{start+page.data.items.length}</bdi> {t("of")} {page.data.total}
      </>}</span>
      {page&&page.data.total>10&&<RowLimit size={size} onChange={n=>{setPage(undefined);request([""]);resize(n);}}/>}
      {page&&page.data.total>size&&<div>
        <button data-obs-first disabled={loading||trail.length===1} onClick={()=>request([""])}>{t("First page")}</button>
        <button data-obs-previous disabled={loading||trail.length===1} onClick={()=>request(trail.slice(0,-1))}>{t("Previous page")}</button>
        <button data-obs-next disabled={loading||!next} onClick={()=>next&&request([...trail,next])}>{t("Next page")}</button>
      </div>}
    </div>
    {error&&<p data-obs-error role="alert">{t(error)} <button onClick={()=>request([...target])}>{t("Retry")}</button></p>}
    {page?.data.items.map(item=><details key={item.id} data-observation="" className="readItem">
      <summary>#{item.ordinal} · {t(label(item.kind))} <code>{item.locator}</code></summary>
      <div className="k-terminal readingFields">
      {item.normalized.map(v=><div key={v.key} className="readField">
        <strong>{v.key}</strong><bdi>{v.value}</bdi><code>{item.field_sources.find(s=>s.key===v.key)?.value}</code>
      </div>)}
      </div>
    </details>)}
  </div>;
}

function Review({row,source,period,analyst,refresh}:{row:Reading;source?:Source;period:string;analyst:boolean;refresh:()=>void}){
  const t=useText();
  const [comp,compare]=useState<Comparison>(),[busy,wait]=useState(false),[error,fail]=useState("");
  const [reason,note]=useState(""),[accept,consent]=useState(false);
  const [retryKey,setRetryKey]=useState<string>();
  const base="readings/"+row.id;
  const partial=row.state==="partial";
  const outcome=comp?.outcome??row.outcome;
  const heading=useRef<HTMLHeadingElement>(null);
  const [params]=useSearchParams();
  const direct=params.get("reading")===row.id;
  useEffect(()=>{if(direct)heading.current?.focus();},[direct,row.id]);
  async function decide(){
    wait(true);fail("");
    const key=retryKey??crypto.randomUUID();
    try{
      if(!comp){
        compare(await api<Comparison>(base+"/comparison",{period}));
        consent(false);note("");
      }else{
        await api(base+"/apply",{period,method:"POST",key,timeoutMs:90000,version:comp.context_version,
          body:{comparison_id:comp.comparison_id,accept_partial:partial,...(partial?{reason}:{} )}});
        setRetryKey(undefined);compare(undefined);refresh();
      }
    }catch(e){
      // A lost response may follow a committed decision. Only replay on explicit
      // confirmation, keeping the original body and key together.
      if(comp&&(!(e instanceof Fault)||e.status>=500||e.problem.code==="pending")){
        setRetryKey(key);
        fail("Approval unconfirmed. Retry the same decision or refresh the reading history.");
      }else{
        setRetryKey(undefined);compare(undefined);fail(problem(e));
      }
    }
    finally{wait(false);}
  }
  return <div className="readReview" data-reading-state={row.state} data-reading-id={row.id}>
    <div className="fileBar"><h3 ref={heading} tabIndex={-1}>{t(label(row.state))} · {row.count==null?"—":formatCount(row.count)} {row.count===1?t("observation"):t("observations")}</h3>
      {row.applied?<><strong className="readApplied" data-applied=""><CheckCircle2/> {t("Current reading")}</strong>
          <Link data-assets-link to={"/assets?"+new URLSearchParams({case:params.get("case")??"",period})}>{t("View assets")}</Link>
          {(source==="nuclei"||isMapped(source))&&<Link data-findings-link to={"/findings?"+new URLSearchParams({case:params.get("case")??"",period,reading_id:row.id})}>{t("View findings")}</Link>}</>:
        !comp&&(partial||row.state==="complete")&&<button data-compare="" disabled={busy} onClick={decide}><GitCompare/> {t("Compare with current")}</button>}
    </div>
    <small>{t("Reading")} {row.id.slice(0,8)} · {row.attempt_id?t("Attempt")+" "+row.attempt_id.slice(0,8):t("Independent reading")} {t("· Context")} {row.context_id.slice(0,8)} · v{row.context_version} · {row.reader_release} · {t(time(row.started_at))}</small>
    {outcome&&<section className="importOutcome" data-import-outcome>
      <strong>{t(row.applied?"Applied records":"Reading summary")} · {formatCount(outcome.unique+outcome.repeated+outcome.context+outcome.rejected)}</strong>
      <dl>{([["unique",source==="nmap"?"Hosts and open services":"Distinct findings"],["repeated","Repeated records"],
        ["context","Context only"],["rejected","Rejected records"]] as const).map(([key,title])=>
          <div key={key}><dt>{t(title)}</dt><dd>{formatCount(outcome[key])}</dd></div>)}</dl>
      <small>{t(row.count===0?"An empty inventory does not prove absence.":"Counts refer to this reading only. Repeated records retain their source locations.")}</small>
    </section>}
    {row.state==="failed"&&<small>{t("Reading stopped. A full count is unavailable.")}</small>}
    {row.applied&&source&&<p data-reading-guide>{source==="csv"?t("Applied CSV rows update assets. They do not create findings."):source==="nmap"
      ?t("This reading updates the asset and service inventory. An open port alone is not a vulnerability.")
      :t("View the findings linked to this reading and review their supporting evidence.")}</p>}
    {partial&&!row.applied&&<p data-partial-notice="">{t("This reading has gaps and has not been applied. An analyst must compare it with the current reading, accept the gaps and record a reason.")}</p>}
    {error&&<p role="alert">{t(error)}</p>}
    {row.state==="running"&&<p role="status">{t("Waiting for the isolated reader…")}</p>}
    {row.issues.length>0&&<div className="readIssues">
      <strong>{row.state==="failed"?t("Reading blocked"):t("Partial reading")} · {row.issues.length} {row.issues.length===1?t("issue"):t("issues")}</strong>
      {source==="csv"&&row.issues.some(i=>["invalid_record","invalid_document"].includes(i.code))&&
        <p>{t("Asset CSV · use address and status or the headers in your custom profile. Use up, down or unknown. Up to 5,000 rows and 8 MiB for reading. Import KEV in Knowledge.")}</p>}
      {row.issues.map((issue,i)=>issue.code==="row_limit"?<div key={i}>
        <p>{issue.path==="file"?t("This reading exceeded its observation limit."):<><code>{issue.path}</code> · {t(issue.message)}</>} {t("No observations were saved.")}</p>
        <p>{source==="nmap"?t("Each host and each port count separately when services are included."):""}
          {analyst&&t(issue.path==="file"&&source==="nmap"
            ?"Choose Read again above to retry this file with the updated reader. No new upload is needed."
            :"Use smaller reports that preserve all records, then upload them separately.")}</p>
      </div>:<p key={i}><code>{issue.path}</code> · {t(issue.message)}</p>)}
    </div>}
    {comp&&<div className="readCompare" data-comparison="">
      <div className="fileBar"><strong>{formatCount(comp.differences.length)} {comp.differences.length===1?t("field change"):t("field changes")}</strong><small>{t("Expires")} {t(time(comp.expires_at))}</small></div>
      {!comp.differences.length&&<p>{t("The observed fields are identical. Selecting this reading still changes the evidence reference.")}</p>}
      {!!comp.differences.length&&<Changes rows={comp.differences}/> }
      {partial&&analyst&&<>
        <label><input type="checkbox" disabled={busy||!!retryKey} checked={accept} onChange={e=>consent(e.target.checked)}/> {t("I accept the documented gaps")}</label>
        <textarea disabled={busy||!!retryKey} aria-label={t("Reason for accepting gaps")} maxLength={4000} value={reason} placeholder={t("Explain why this partial reading is acceptable")} onChange={e=>note(e.target.value)}/>
      </>}
      <div className="fileBar readDecision">{analyst&&comp.differences.length>0&&<small>{t("Applies all")} {formatCount(comp.differences.length)} {t("field changes, including hidden rows.")}</small>}
        <button data-close-comparison="" disabled={busy} onClick={()=>{compare(undefined);setRetryKey(undefined);fail("");}}>{t("Close comparison")}</button>
        {analyst&&<button className="primary" data-apply="" disabled={busy||(partial&&(!accept||!reason.trim()))} onClick={decide}>{busy?t("Applying reading…"):retryKey?t("Retry approval"):t("Apply reading")}</button>}</div>
    </div>}
    {!!row.count&&<div hidden={!!comp}><Observations key={period+row.id} base={base} period={period}/></div>}
  </div>;
}

export function Readings({preferred,receipt,period,analyst,original,verified,copying,lock,refresh}:Props){
  const t=useText();
  const [params,go]=useSearchParams();
  const [history,set]=useState<Reading[]>();
  const [reopen,open]=useState("");
  const [error,fail]=useState(""),[tick,reload]=useState(0),[pending,track]=useState("");
  const path="receipts/"+receipt.id+"/readings",source=readerFor(receipt.media_type);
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
    <div className="fileBar"><h2><BookOpenCheck/> {t("File readings · #")}{receipt.number} <bdi>{receipt.original_name}</bdi></h2>
      <div>
        {analyst&&source&&row&&row.state!=="running"&&original&&<button data-reread="" aria-expanded={reread}
          disabled={copying||!!pending} onClick={()=>open(reread?"":row.id)}>
          {reread?t("Hide options"):t("Read again")}</button>}
        <button onClick={update}><RefreshCw/> {t("Reload")}</button>
      </div>
    </div>
    {error&&<p role="alert">{t(error)}</p>}
    <div hidden={!!row&&!reread}>
    {analyst&&(!source?<p>{t("No compatible reader for this file.")}</p>:
      !original?<p role="alert">{t("A verified original is required before reading.")}</p>:
      <ReadAction preferred={preferred} key={source+":"+selected} revision={tick} receipt={receipt} source={source} period={period} row={row}
        verified={verified} refresh={refresh} blocked={!history||!!pending||invalid||copying||row?.state==="running"}
        queued={track} lock={lock}/>)}
    </div>
    {invalid?<p role="alert">{t("Reading unavailable for this receipt or attempt.")}</p>:history&&!history.length&&<p>{t("No readings yet. The original receipt is preserved.")}</p>}
    {history&&history.length>0&&<div className="readLayout">
      <div className="readHistory"><h3><History/> {t("History ·")} {history.length}</h3>
        <Paged rows={history} selected={row?.id}>{(pageRows,start)=>pageRows.map((item,i)=><Link key={item.id} to={"?"+target(item.id)} aria-current={item.id===row?.id?"page":undefined}>
          <strong>#{history.length-start-i} · {t(label(item.state))}</strong>
          <small>{item.attempt_id?t("Attempt")+" "+item.attempt_id.slice(0,8):t("Independent")}</small>
          <small>{t(time(item.started_at))}</small>{item.applied&&<small className="readApplied">{t("Current")}</small>}
        </Link>)}</Paged>
      </div>
      {row&&<Review source={sourceForRelease(receipt.media_type,row.reader_release)} key={row.id+row.context_version+row.state} row={row} analyst={analyst} period={period} refresh={update}/>}
    </div>}
  </section>;
}
