import {useEffect,useState} from "react";
import {Link} from "react-router";
import {FileCheck2,RefreshCw,ClipboardCheck,ShieldCheck,Radio,Layers} from "lucide-react";
import type {Batch,Engagement,Reading,Receipt,Scope,Session,Finding,Report} from "../../../../../docs/api/contracts";
import {ReviewPanel} from "./ReviewPanel";
import {formatCount,formatTimestamp,useText} from "../../locale";
import {api} from "../access/api";
import {label} from "../readers/library";

type Page<T>={items:T[];next_cursor:string|null};
async function rows<T>(path:string,period:string|undefined,signal:AbortSignal){
  const items:T[]=[];
  let cursor:string|null=null;
  do{
    signal.throwIfAborted();
    const page:Page<T>=await api(path+"?limit=100"+(cursor?"&cursor="+encodeURIComponent(cursor):""),{period});
    items.push(...page.items);
    cursor=page.next_cursor;
  }while(cursor);
  return items;
}

// A refresh or access failure must never keep a prior assignment's evidence on screen.
function useRows<T>(path:string,period:string|undefined,session:Session){
  const [data,set]=useState<T[]|null>();
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    rows<T>(path,period,signal).then(value=>{if(!signal.aborted)set(value);},()=>{if(!signal.aborted)set(null);});
    return ()=>controller.abort();
  },[path,period,session]);
  return data;
}
function Pending({failed}:{failed:boolean}){
  const t=useText();
  return failed?<p data-tools-error="" role="alert">{t("Cannot confirm access. Refresh the list.")}</p>:
    <p role="status">{t("Loading…")}</p>;
}

type Props={session:Session;view:string};
type Context={session:Session;item:Engagement};

function RequestPreview({item,session}:Context){
  const t=useText();
  const [scope,set]=useState<Scope|null>();
  const [tool,choose]=useState("Nmap");
  const [reason,edit]=useState("");
  useEffect(()=>{
    let live=true;
    api<Scope>("engagements/"+item.id+"/scope",{period:item.period_id}).then(
      data=>{if(live)set(data);},()=>{if(live)set(null);});
    return ()=>{live=false;};
  },[item,session]);
  if(!scope)return <Pending failed={scope===null}/>;
  return <div className="scanRequest" data-scope-summary="">
  <section className="box">
    <h2><Layers/>{t("Scan profile")}</h2>
    <div className="scanFields scanLibrary">
      {["Nmap","Nuclei"].map((name,i)=><button key={name} aria-pressed={tool===name} onClick={()=>choose(name)}>
        {i?<ShieldCheck/>:<Radio/>}<span>{name}<small>{i?"JSONL":"XML"} · {t("Preview only")}</small></span>
      </button>)}
    </div>
    <h2><ShieldCheck/>{t("Frozen scope")} · {formatCount(scope.revision)}</h2>
    <dl className="scanFacts">
      <div><dt>{t("Included")}</dt><dd>{scope.limits.join(" · ")}</dd></div>
      <div><dt>{t("Excluded")}</dt><dd>{scope.exclusions.join(" · ")||"—"}</dd></div>
    </dl>
    <div className="scanNote">{t("Scope labels describe authorization. This view does not expose target addresses or build commands.")}</div>
    <label>{t("Approved targets")}<select disabled><option>{t("Execution unavailable")}</option></select></label>
    <label>{t("Request reason")}<textarea maxLength={300} value={reason} onChange={e=>edit(e.target.value)} rows={2}/></label>
  </section>
  <aside className="box">
    <h2><ClipboardCheck/>{t("Request summary")}</h2>
    <div className="scanTerminal" dir="ltr">{item.reference} · {tool} · v{scope.revision}</div>
    <div className="scanLine"><span>{t("Tool")}</span><bdi>{tool}</bdi></div>
    <div className="scanLine"><span>{t("Scan profile")}</span>{t("No published scan profile")}</div>
    <p dir="auto">{reason||"—"}</p>
    <div className="scanNote">{t("Local preview only. Nothing is saved or sent.")}</div>
    <button className="primary" data-launch="" disabled>{t("Start scan")}</button>
  </aside></div>;
}

function Review({item,session,view}:Context & {view:string}){
  const data=useRows<Finding>("engagements/"+item.id+"/findings",item.period_id,session);
  if(!data)return <Pending failed={data===null}/>;
  return view==="reports"?<Builder item={item} session={session} data={data}/>:<ReviewPanel item={item} rows={data}/>;
}

function Builder({item,session,data}:Context & {data:Finding[]}){
  const reports=useRows<Report>("engagements/"+item.id+"/reports",item.period_id,session);
  if(!reports)return <Pending failed={reports===null}/>;
  return <ReviewPanel item={item} rows={data} reports={reports}/>;
}

function ReadHistory({receipt,item,session}:Context & {receipt:Receipt}){
  const t=useText();
  const readings=useRows<Reading>("receipts/"+receipt.id+"/readings",item.period_id,session);
  if(!readings)return <Pending failed={readings===null}/>;
  const url=new URLSearchParams({case:item.id,period:item.period_id,batch:receipt.batch_id,receipt:receipt.id});
  return <>
    <div className="scanLine"><h2><FileCheck2/> <bdi>{receipt.original_name}</bdi></h2><span>{t("Imported file")}</span></div>
    <div className="scanNote"><small>SHA-256</small><code data-evidence-digest="" dir="ltr">{receipt.sha256}</code>
      <p>{t("The hash protects the received bytes. Collection and completeness before receipt are unverified.")}</p></div>
    <div>{t("Received")} · {formatTimestamp(receipt.received_at)} · {formatCount(receipt.size_bytes)} {t("Bytes")}</div>
    <h3>{t("Reading history")}</h3>
    {!readings.length&&<p>{t("No readings yet.")}</p>}
    {readings.map(row=><details key={row.id} className="scanRecord">
      <summary><bdi>{row.reader_release}</bdi> · {row.applied?t("Applied"):t(label(row.state))} · {formatTimestamp(row.started_at)}</summary>
      <dl className="scanFacts">
        <div><dt>{t("File reader version")}</dt><dd>{row.reader_release}</dd></div>
        <div><dt>{t("Reading finished")}</dt><dd>{formatTimestamp(row.ended_at)}</dd></div>
        <div><dt>{t("Records")}</dt><dd>{row.count===null?"—":formatCount(row.count)}</dd></div>
        <div><dt>{t("Reading issues")}</dt><dd>{formatCount(row.issues.length)}</dd></div>
      </dl>
      <Link to={"/files?"+url+"&reading="+encodeURIComponent(row.id)}>{t("Review this reading")}</Link>
    </details>)}
    <Link to={"/files?"+url}>{t("Open evidence and integrity checks")}</Link>
  </>;
}

function ReceiptList({batch,...context}:Context & {batch:Batch}){
  const t=useText();
  const files=useRows<Receipt>("batches/"+batch.id+"/receipts",context.item.period_id,context.session);
  const [selected,select]=useState("");
  if(!files)return <Pending failed={files===null}/>;
  const receipt=files.find(r=>r.id===selected)??files[0];
  if(!receipt)return <p>{t("This batch has no originals yet.")}</p>;
  return <>
    <label>{t("Receipt / original")}<select value={receipt.id} onChange={e=>select(e.target.value)}>
      {files.map(r=><option key={r.id} value={r.id}>#{r.number} · {r.original_name}</option>)}
    </select></label>
    <ReadHistory {...context} key={receipt.id} receipt={receipt}/>
  </>;
}

function Batches({item,session}:Context){
  const t=useText();
  const batches=useRows<Batch>("engagements/"+item.id+"/batches",item.period_id,session);
  const [selected,select]=useState("");
  if(!batches)return <Pending failed={batches===null}/>;
  const batch=batches.find(b=>b.id===selected)??batches[0];
  if(!batch)return <section className="box"><p>{t("No batches yet.")}</p>
    <Link to={"/files?"+new URLSearchParams({case:item.id,period:item.period_id})}>{t("Evidence")}</Link></section>;
  return <section className="box">
    <label>{t("Evidence batch")}<select value={batch.id} onChange={e=>select(e.target.value)}>
      {batches.map(b=><option key={b.id} value={b.id}>{b.reference} · {b.source}</option>)}
    </select></label>
    <p>{t("Coverage ·")} {t(label(batch.completeness))} · {t("Observed")} {formatTimestamp(batch.observed_at)}</p>
    <ReceiptList key={batch.id} item={item} session={session} batch={batch}/>
  </section>;
}

function Assigned({session,view}:Props){
  const t=useText();
  const cases=useRows<Engagement>("engagements",undefined,session);
  const [selected,select]=useState<{id:string;period:string}|null>(null);
  if(!cases)return <Pending failed={cases===null}/>;
  const item=cases.find(c=>c.id===selected?.id&&c.period_id===selected.period);
  return <>
    <label>{t("Engagement")}<select data-case-choice="" value={item?.id??""} onChange={e=>{
      const found=cases.find(c=>c.id===e.target.value);
      select(found?{id:found.id,period:found.period_id}:null);
    }}>
      <option value="">{t("Choose an assigned engagement")}</option>
      {cases.map(c=><option value={c.id} key={c.id}>{c.reference} · {c.name}</option>)}
    </select></label>
    {!cases.length&&<p>{t("No assigned engagements.")}</p>}
    {item&&<div key={item.id+":"+item.period_id} className="scanSections">
      {view==="findings"||view==="reports"?<Review item={item} session={session} view={view}/>:
       view==="request"?<RequestPreview session={session} item={item}/>:<>
        {view==="jobs"&&<section className="box"><h2>{t("Scan jobs")}</h2>
          <div className="scanMetrics">{["Queued","Running","Cancelled"].map(state=>
            <div key={state}>{t(state)}<strong>—</strong></div>)}</div>
          <div className="scanOverflow"><table data-job-table=""><thead><tr>
            {["Task","Tool","Status","Progress","Container","Results","Actions"].map(h=><th key={h}>{t(h)}</th>)}
          </tr></thead><tbody><tr><td colSpan={7}>{t("No scan jobs. Imported readings below are separate from scan activity.")}</td></tr></tbody></table></div>
          <details><summary>{t("Job status guide")}</summary>
            <p>{["Queued","Running","Receiving output","Ready for review","Applied","Failed","Cancelled","Unknown"].map(s=>t(s)).join(" · ")}</p>
          </details>
          <div className="scanLine"><button disabled>{t("Cancel job")}</button><button disabled>{t("Request again")}</button></div>
        </section>}
        <Batches item={item} session={session}/>
      </>}
    </div>}
  </>;
}

export function EvidenceReview(props:Props){
  const t=useText();
  const [stamp,refresh]=useState(0);
  useEffect(()=>{
    const clear=()=>refresh(n=>n+1);
    window.addEventListener("live-revoked",clear);
    window.addEventListener("offline",clear);
    window.addEventListener("online",clear);
    return ()=>{
      window.removeEventListener("live-revoked",clear);
      window.removeEventListener("offline",clear);
      window.removeEventListener("online",clear);
    };
  },[]);
  return <div className="box scanSections">
    <div className="scanLine"><h2>{t("Assigned engagements")}</h2>
      <button data-refresh-tools="" onClick={()=>refresh(n=>n+1)}><RefreshCw/>{t("Refresh")}</button></div>
    <Assigned key={stamp} {...props}/>
  </div>;
}
