import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {WorkspacePanel} from "../shell/WorkspacePanel";
import {useText,formatCount,formatTimestamp as date} from "../../locale";
import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowLeft,Copy,Download,FileCheck2,FolderOpen,Plus,RefreshCw,Upload} from "lucide-react";
import type {Batch,Engagement,Integrity,Job,Receipt,Session} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {Readings} from "./Readings";
import {Deposit} from "./Deposit";
import {ImportGrantsPanel} from "./ImportGrants";
import {nativeSources,sources,type NativeFile} from "../readers/library";
import "./files.css";

type Snapshot={engagement:Engagement;batches:Batch[];batch?:Batch;rows:Receipt[];receipt?:Receipt;checks:Integrity[]};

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
  const t=useText();
  const [params,go]=useSearchParams();
  const id=params.get("case")??"",period=params.get("period")??"",b=params.get("batch"),r=params.get("receipt");
  const analyst=session.user.role==="analyst";
  const [snapshot,set]=useState<Snapshot>(),[revision,tick]=useState(0);
  const [error,fail]=useState(false),[note,say]=useState("");
  const [dialog,show]=useState<{mode:"batch"|"upload"|"copy";source:Snapshot;uploadNext?:boolean;native?:NativeFile}>();
  const [remaining,pending]=useState<NativeFile>();
  const [imported,remember]=useState<Receipt[]>([]);
  const [invalidPair,rejectPair]=useState(false);
  // Pin both identity and expected version for the full lifetime of the form.
  // A background refresh must never redirect an upload to a newer batch.
  const [next,open]=useState<{batch?:string;receipt?:string}>();
  const [batchFilter,filterBatches]=useState("");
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
      .catch(()=>{if(!stale){set(undefined);show(undefined);pending(undefined);remember([]);fail(true);}});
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
  if(error)return <section className="box"><p role="alert">{t("Evidence unavailable. Check the assignment or reopen the engagement.")}</p>
    <Link to="/engagements">{t("Return to engagements")}</Link></section>;
  if(!snapshot)return <p role="status">{t("Loading evidence…")}</p>;
  const {engagement:e,batches,batch,rows,receipt,checks}=snapshot;
  const parent="/engagements?case="+id+(session.user.role==="manager"?"&client="+e.client_id:"&period="+period);
  const url=(batch:string,receipt?:string)=>"?case="+id+"&period="+period+"&batch="+batch+(receipt?"&receipt="+receipt:"");
  const selected=(!b||batch?.id===b)&&(!r||receipt?.id===r);
  const original=checks.find(x=>x.copy_kind==="original");
  const visibleBatches=batches.filter(x=>batches.length<=1||[x.reference,x.source].join(" ").toLowerCase().includes(batchFilter.trim().toLowerCase()));
  // Each source keeps its own coverage, time, batch version and retry key. Only
  // the local file awaiting its turn lives in memory, never in browser storage.
  function chooseFiles(files:File[],current:Snapshot){
    if(!files.length)return;
    const picked:NativeFile[]=[];
    for(const file of files){
      const source=nativeSources.find(k=>file.name.toLowerCase().endsWith(sources[k].extension));
      if(!source||!file.size||file.size>16777216||picked.some(v=>v.source===source)){
        rejectPair(true);return;
      }
      picked.push({file,source});
    }
    rejectPair(false);remember([]);pending(picked[1]);
    show({mode:"batch",source:current,uploadNext:true,native:picked[0]});
  }
  return <section className="evidence" data-evidence>
    <WorkspacePanel job={e} to={parent}>{batches.length>0&&batches.slice(0,3).map(x=>
      <Link key={x.id} to={url(x.id)} aria-current={(x.id===batch?.id)||undefined}><FolderOpen/><span><bdi>{x.reference}</bdi></span></Link>)}</WorkspacePanel>
    <Link to={parent}><ArrowLeft/> {e.client_name} / {e.name}</Link>
    <div className="fileBar"><SectionTitle area="evidence">{t("Evidence files")}</SectionTitle><div>
      <button onClick={refresh}><RefreshCw/> {t("Refresh")}</button>
      {analyst&&<button data-batch-new disabled={reading||!selected} onClick={()=>show({mode:"batch",source:snapshot})}><Plus/> {t("New batch")}</button>}
      {analyst&&<button className="primary" data-upload disabled={reading||!selected}
        onClick={()=>show({mode:batch?"upload":"batch",source:snapshot,uploadNext:!batch})}>
        <Upload/> {t("Upload results")}</button>}
    </div></div>
    {analyst&&<section className="nativeImport" aria-label={t("Import saved files")}>
      <div className="fileBar">
        <div><FileCheck2 aria-hidden="true"/><strong>{t("Import saved files")}</strong><bdi>Nmap XML · Nuclei JSONL</bdi></div>
        <label className="nativePicker">{t("Choose one or both files")}
          <input data-native-files type="file" multiple accept={nativeSources.map(k=>sources[k].extension).join(",")} disabled={reading||!selected||!!remaining}
            onChange={event=>{chooseFiles(Array.from(event.target.files??[]),snapshot);event.target.value="";}}/>
        </label>
      </div>
      <small>{t("Each file gets a separate batch and receipt. Review each reading before applying it.")}</small>
      {invalidPair&&<p role="alert">{t("Choose at most one XML and one JSONL file, each non-empty and up to 16 MiB.")}</p>}
      {!!imported.length&&<div className="fileBar"><div>{imported.map(item=>
        <Link key={item.id} data-native-receipt to={url(item.batch_id,item.id)} aria-current={receipt?.id===item.id?"page":undefined}>
          <FileCheck2/> {t("Receipt #")}{item.number} · <bdi>{item.original_name}</bdi>
        </Link>)}</div>
        {remaining&&<div><button data-next-file disabled={reading||!selected} onClick={()=>
          show({mode:"batch",source:snapshot,uploadNext:true,native:remaining})}>
          {t("Continue with")} <bdi>{remaining.file.name}</bdi></button>
          <button onClick={()=>pending(undefined)}>{t("Skip this file")}</button></div>}
      </div>}
    </section>}
    {analyst&&!receipt&&!remaining&&<p>{t("For inventory use Nmap XML or asset CSV. For findings use Nuclei JSONL or a published field mapping.")}
      {batch?<span> {t("Selected batch:")} <strong>{batch.reference}</strong></span>:t("First, give these files a batch name and source.")}</p>}
    {note&&<p role="status">{t(note)}</p>}
    {session.user.role==="manager"&&selected&&batch&&<ImportGrantsPanel key={batch.id+session.period_id} batch={batch} period={session.period_id} revision={revision}/>}
    {selected&&receipt&&<Readings preferred={batch?.source} key={period+receipt.id} receipt={receipt} period={period} analyst={analyst}
      original={original?.outcome==="verified"} verified={checks.some(x=>x.copy_kind==="working"&&x.outcome==="verified")}
      copying={!!job} lock={lockReading} refresh={refresh}/>}
    <div className="fileLayout">
      <aside className="box"><h2>{t("Batches ·")} {batches.length}</h2>
        {batches.length>1&&<input className="batchFilter" type="search" value={batchFilter} onChange={e=>filterBatches(e.target.value)}
          aria-label={t("Search batches")} placeholder={t("Search batches")}/>}
        {batches.length>1&&!visibleBatches.length&&<p role="status">{t("No matching batches")}</p>}
        <Paged rows={visibleBatches} selected={batch?.id}>{pageRows=>pageRows.map(x=><Link key={x.id} to={url(x.id)} aria-current={x.id===batch?.id?"page":undefined}>
          <FolderOpen/><span><strong>{x.reference}</strong><small>{x.source}</small></span></Link>)}</Paged>
        {!batch&&<p>{t("No batches yet.")}</p>}</aside>
      <div className="fileBody">
      {!batch?<section className="box"><h2>{t("Collect evidence")}</h2><p>{analyst?t("Choose Upload results to create your first batch and select a file. You can add more files to the same batch."):t("No evidence has been deposited.")}</p></section>:
        <section className="box">
          <div className="fileBar"><h2>{batch.reference} · {rows.length} {t("receipts")}</h2><small>{t("Coverage ·")} {batch.completeness}</small></div>
          <p>{t("Observed")} {batch.observed_at?date(batch.observed_at):t("time unknown ·")+" "+batch.missing_reason}</p>
          {rows.length?<Paged rows={rows} selected={receipt?.id}>{pageRows=><div className="fileTable" tabIndex={0}><table className="k-table"><thead><tr><th>{t("Receipt / original")}</th><th>{t("Received")}</th><th>{t("Bytes")}</th><th>SHA-256</th></tr></thead>
            <tbody>{pageRows.map(x=><tr key={x.id} data-receipt={x.number} className={receipt?.id===x.id?"chosen":""}>
            <td><Link to={url(batch.id,x.id)}>#{x.number} · <bdi>{x.original_name}</bdi></Link></td>
            <td>{date(x.received_at)}</td><td>{formatCount(x.size_bytes)}</td><td><code>{x.sha256.slice(0,12)}…</code></td>
            </tr>)}</tbody></table></div>}</Paged>:<p>{t("This batch has no originals yet.")}</p>}
        </section>}
      {receipt&&<section className="box" data-selected={receipt.number}>
        <div className="fileBar"><h2><FileCheck2/> {t("Receipt #")}{receipt.number}</h2>
        <div><button data-download disabled={busy} onClick={()=>download(receipt)}><Download/> {t("Download original")}</button>
        {analyst&&<button data-copy disabled={!!job||reading||!selected} onClick={()=>show({mode:"copy",source:snapshot})}><Copy/> {t("Prepare copy")}</button>}</div></div>
        <div className="fileHash"><strong><bdi>{receipt.original_name}</bdi></strong> · {t("Imported file")} · {receipt.media_type}
          <code>SHA-256 · {receipt.sha256}</code></div>
        <h3>{t("Latest integrity checks")}</h3>
        {original&&original.outcome!=="verified"&&<p role="alert">{t("Original unavailable. Verification is required before use.")}</p>}
        {[...checks].sort((a,b)=>(a.ordinal??0)-(b.ordinal??0)).map(x=>
          <div className="fileCheck" key={x.ordinal??"original"} data-outcome={x.outcome}>
            <strong>{x.ordinal?t("Working copy #")+x.ordinal:t("Original")}</strong>
            <span>{t(x.outcome)}</span><small>{x.reason?.replaceAll("_"," ")} {date(x.checked_at)}</small>
          </div>)}
      </section>}
      </div>
    </div>
    {analyst&&dialog&&<Deposit key={dialog.mode} native={dialog.native} accept={dialog.native?sources[dialog.native.source].extension:undefined} uploadNext={dialog.uploadNext} mode={dialog.mode} engagement={id} period={period} batch={dialog.source.batch} receipt={dialog.source.receipt} receipts={dialog.source.rows}
      close={()=>{show(undefined);say("");if(dialog.native&&(dialog.mode==="upload"||!imported.length))pending(undefined);}} saved={(result,details)=>{
        if(dialog.uploadNext&&details?.batch){
          // Keep the new batch pinned even if the list refreshes while choosing a file.
          show({mode:"upload",native:dialog.native,source:{...dialog.source,batch:details.batch,rows:[],receipt:undefined}});
          say(dialog.native?"":"Batch created. Choose a file to upload.");
          open(result);refresh();return;
        }
        if(dialog.native&&details?.receipt){
          const saved=details.receipt;
          remember(list=>[...list,saved]);
          if(dialog.native===remaining)pending(undefined);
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
