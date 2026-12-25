import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowLeft,Copy,Download,FileCheck2,FolderOpen,Plus,RefreshCw,Upload} from "lucide-react";
import type {Batch,Engagement,Integrity,Job,Receipt,Session} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {Readings} from "./Readings";
import {Deposit} from "./Deposit";
import "./files.css";

type Snapshot={engagement:Engagement;batches:Batch[];batch?:Batch;rows:Receipt[];receipt?:Receipt;checks:Integrity[]};
const date=(v:string)=>new Date(v).toLocaleString("en-GB");
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

async function pages<T>(path:string,period:string){
  let cursor:string|null=null;
  const result:T[]=[];
  do{
    const page:{items:T[];next_cursor:string|null}=await api(path+"?limit=100"+(cursor?"&cursor="+encodeURIComponent(cursor):""),{period});
    result.push(...page.items);
    cursor=page.next_cursor;
  }while(cursor);
  return result;
}

async function load(id:string,period:string,b:string|null,r:string|null):Promise<Snapshot>{
  if(!uuid.test(id)||!uuid.test(period)||[b,r].some(x=>x!==null&&!uuid.test(x)))throw Error();
  const engagement=await api<Engagement>("engagements/"+id,{period});
  const batches=await pages<Batch>("engagements/"+id+"/batches",period);
  const batch=b?batches.find(row=>row.id===b):batches[0];
  if(b&&!batch)throw Error();
  const rows=batch?await pages<Receipt>("batches/"+batch.id+"/receipts",period):[];
  if(r&&!rows.some(row=>row.id===r))throw Error();
  const receipt=r?await api<Receipt>("receipts/"+r,{period}):rows[0];
  const checks=receipt?await pages<Integrity>("receipts/"+receipt.id+"/integrity",period):[];
  return {engagement,batches,batch,rows,receipt,checks};
}

export function Files({session}:{session:Session}){
  const [params]=useSearchParams();
  // Assignment changes invalidate all local forms, pending identifiers and attachment selections.
  return <EvidenceWorkspace key={params.get("case")+":"+params.get("period")} session={session}/>;
}

function EvidenceWorkspace({session}:{session:Session}){
  const [params,go]=useSearchParams();
  const id=params.get("case")??"",period=params.get("period")??"",b=params.get("batch"),r=params.get("receipt");
  const analyst=session.user.role==="analyst";
  const [snapshot,set]=useState<Snapshot>(),[revision,tick]=useState(0);
  const [error,fail]=useState(false),[note,say]=useState("");
  const [dialog,show]=useState<{mode:"batch"|"upload"|"copy";source:Snapshot;uploadNext?:boolean}>();
  // Pin both identity and expected version for the full lifetime of the form.
  // A background refresh must never redirect an upload to a newer batch.
  const [next,open]=useState<{batch?:string;receipt?:string}>();
  const [reading,lockReading]=useState(false);
  const [job,track]=useState(""),[busy,wait]=useState(false);
  const refresh=()=>tick(n=>n+1);
  useEffect(()=>{
    if(!next)return;
    open(undefined);
    go({case:id,period,...next});
  },[next,id,period,go]);
  useEffect(()=>{
    let stale=false;
    load(id,period,b,r).then(value=>{if(!stale){set(value);fail(false);}})
      .catch(()=>{if(!stale){set(undefined);show(undefined);fail(true);}});
    return ()=>{stale=true;};
  },[id,period,b,r,session,revision]);
  useEffect(()=>{
    if(!job)return;
    let stopped=false,timer=0;
    async function poll(){
      try{
        const status=await api<Job>("jobs/"+job,{period});
        if(stopped)return;
        if(["queued","leased","waiting"].includes(status.state)){
          timer=window.setTimeout(poll,900);return;
        }
        say(status.state==="done"?"Working copy verified.":"Copy unavailable. Review the latest checks.");
      }catch{if(stopped)return;say("Could not confirm copy status. Refresh to check again.");}
      track("");refresh();
    }
    void poll();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[job,period]);
  async function download(row:Receipt){
    wait(true);say("");
    try{
      const response=await fetch("/api/v1/receipts/"+row.id+"/file",{headers:{"X-Period-ID":period},cache:"no-store"});
      if(!response.ok||response.headers.get("content-type")!=="application/octet-stream")throw Error();
      const a=document.createElement("a");
      a.href=URL.createObjectURL(await response.blob());
      a.download=row.original_name;a.click();window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      say("Original verified and download requested.");
    }catch{say("Download blocked. Check access and file integrity.");}
    finally{wait(false);refresh();}
  }
  if(error)return <section className="box"><p role="alert">Evidence unavailable. Check the assignment or reopen the engagement.</p>
    <Link to="/engagements">Return to engagements</Link></section>;
  if(!snapshot)return <p role="status">Loading evidence…</p>;
  const {engagement:e,batches,batch,rows,receipt,checks}=snapshot;
  const parent="/engagements?case="+id+(session.user.role==="manager"?"&client="+e.client_id:"&period="+period);
  const url=(batch:string,receipt?:string)=>"?case="+id+"&period="+period+"&batch="+batch+(receipt?"&receipt="+receipt:"");
  const selected=(!b||batch?.id===b)&&(!r||receipt?.id===r);
  const original=checks.find(x=>x.copy_kind==="original");
  return <section className="evidence" data-evidence>
    <Link to={parent}><ArrowLeft/> {e.client_name} / {e.name}</Link>
    <div className="fileBar"><h1>Evidence files</h1><div>
      <button onClick={refresh}><RefreshCw/> Refresh</button>
      {analyst&&<button data-batch-new disabled={reading||!selected} onClick={()=>show({mode:"batch",source:snapshot})}><Plus/> New batch</button>}
      {analyst&&<button className="primary" data-upload disabled={reading||!selected}
        onClick={()=>show({mode:batch?"upload":"batch",source:snapshot,uploadNext:!batch})}>
        <Upload/> Upload results</button>}
    </div></div>
    {analyst&&!receipt&&<p>Upload Nmap XML or Nuclei JSONL for analysis. CSV is stored as evidence only.
      {batch?<span> Selected batch: <strong>{batch.reference}</strong></span>:" First, give these files a batch name and source."}</p>}
    {note&&<p role="status">{note}</p>}
    {selected&&receipt&&<Readings key={period+receipt.id} receipt={receipt} period={period} analyst={analyst}
      original={original?.outcome==="verified"} verified={checks.some(x=>x.copy_kind==="working"&&x.outcome==="verified")}
      copying={!!job} lock={lockReading} refresh={refresh}/>}
    <div className="fileLayout">
      <aside className="box"><h2>Batches · {batches.length}</h2>
        {batches.map(x=><Link key={x.id} to={url(x.id)} aria-current={x.id===batch?.id?"page":undefined}>
          <FolderOpen/><span><strong>{x.reference}</strong><small>{x.source}</small></span></Link>)}
        {!batch&&<p>No batches yet.</p>}</aside>
      <div className="fileBody">
      {!batch?<section className="box"><h2>Collect evidence</h2><p>{analyst?"Choose Upload results to create your first batch and select a file. You can add more files to the same batch.":"No evidence has been deposited."}</p></section>:
        <section className="box">
          <div className="fileBar"><h2>{batch.reference} · {rows.length} receipts</h2><small>Coverage · {batch.completeness}</small></div>
          <p>Observed {batch.observed_at?date(batch.observed_at):"time unknown · "+batch.missing_reason}</p>
          {rows.length?<div className="fileTable" tabIndex={0}><table><thead><tr><th>Receipt / original</th><th>Received</th><th>Bytes</th><th>SHA-256</th></tr></thead>
            <tbody>{rows.map(x=><tr key={x.id} data-receipt={x.number} className={receipt?.id===x.id?"chosen":""}>
            <td><Link to={url(batch.id,x.id)}>#{x.number} · <bdi>{x.original_name}</bdi></Link></td>
            <td>{date(x.received_at)}</td><td>{x.size_bytes.toLocaleString()}</td><td><code>{x.sha256.slice(0,12)}…</code></td>
            </tr>)}</tbody></table></div>:<p>This batch has no originals yet.</p>}
        </section>}
      {receipt&&<section className="box" data-selected={receipt.number}>
        <div className="fileBar"><h2><FileCheck2/> Receipt #{receipt.number}</h2>
        <div><button data-download disabled={busy} onClick={()=>download(receipt)}><Download/> Download original</button>
        {analyst&&<button data-copy disabled={!!job||reading||!selected} onClick={()=>show({mode:"copy",source:snapshot})}><Copy/> Prepare copy</button>}</div></div>
        <div className="fileHash"><strong><bdi>{receipt.original_name}</bdi></strong> · {receipt.media_type}
          <code>SHA-256 · {receipt.sha256}</code></div>
        <h3>Latest integrity checks</h3>
        {original&&original.outcome!=="verified"&&<p role="alert">Original unavailable. Verification is required before use.</p>}
        {[...checks].sort((a,b)=>(a.ordinal??0)-(b.ordinal??0)).map(x=>
          <div className="fileCheck" key={x.ordinal??"original"} data-outcome={x.outcome}>
            <strong>{x.ordinal?"Working copy #"+x.ordinal:"Original"}</strong>
            <span>{x.outcome}</span><small>{x.reason?.replaceAll("_"," ")} {date(x.checked_at)}</small>
          </div>)}
      </section>}
      </div>
    </div>
    {dialog&&<Deposit key={dialog.mode} uploadNext={dialog.uploadNext} mode={dialog.mode} engagement={id} period={period} batch={dialog.source.batch} receipt={dialog.source.receipt}
      close={()=>{show(undefined);say("");}} saved={(result,details)=>{
        if(dialog.uploadNext&&details?.batch){
          // Keep the new batch pinned even if the list refreshes while choosing a file.
          show({mode:"upload",source:{...dialog.source,batch:details.batch,receipt:undefined}});
          say("Batch created. Choose a file to upload.");
          open(result);refresh();return;
        }
        show(undefined);
        if(result.job){
          track(result.job);say("Copy requested. Waiting for the local worker…");
          open({batch:dialog.source.batch!.id,receipt:dialog.source.receipt!.id});
        }
        else{say(result.receipt?"":"Batch created.");open(result);refresh();}
      }}/>}
  </section>;
}
