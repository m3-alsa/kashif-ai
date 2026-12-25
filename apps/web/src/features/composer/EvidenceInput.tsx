import {useText} from "../../locale";
import {useEffect,useState,type ComponentProps} from "react";
import {Link} from "react-router";
import type {Batch,Engagement,Integrity,Job,ReceiptPage} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import type {Deposit} from "../files/Deposit";
import "../files/files.css";
import {sources,type Source} from "../readers/library";
import {pages,type EvidenceFile} from "./data";

export type DepositDialog=Omit<ComponentProps<typeof Deposit>,"engagement"|"period"|"close"|"embedded">;
export type EvidenceActions={
  show:(dialog:DepositDialog)=>void;denied:()=>void;remember:(file:EvidenceFile)=>void;
};
type Props=EvidenceActions&{
  job:Engagement;source:Source;file?:EvidenceFile;locked:boolean;attach:(ref?:string)=>void;
};
function deniedAccess(error:unknown){
  return error instanceof Fault&&["sign_in_required","forbidden","not_found"].includes(error.problem.code);
}

export function EvidenceInput(props:Props){
  const t=useText();
  const {job,file,locked,attach,remember,source}=props;
  const [open,browse]=useState(false);
  function link(file:EvidenceFile){
    remember(file);attach(file.id);browse(false);
  }
  return <div className="evSource">
    <div className="cBar"><strong>{t("Primary input ·")} {sources[source].format}</strong>
      {!locked&&<button type="button" data-browse-receipts aria-expanded={open} onClick={()=>browse(!open)}>
        {open?t("Close picker"):file?t("Change file"):<>{t("Upload")} <bdi>{sources[source].format}</bdi> {t("or choose existing")}</>}</button>}</div>
    {open&&<Picker {...props} link={link}/>}
    {file?<div className="evSource" data-linked-receipt={file.id}>
      <strong>{file.batch.reference} · #{file.number} · <bdi>{file.original_name}</bdi></strong>
      <span>{t("Coverage ·")} {t(file.batch.completeness||"unknown")} {t("· Observed")} {file.batch.observed_at?displayTime(file.batch.observed_at,t("unknown")):t("unknown")}</span>
      <span>{t("Received")} {displayTime(file.received_at,t("unknown"))} · {file.size_bytes.toLocaleString()} {t("bytes · SHA-256")} {file.sha256.slice(0,12)}…</span>
      <CopyStatus key={file.id} {...props} file={file}/>
      <div className="cBar">
        <Link to={"/files?case="+job.id+"&period="+job.period_id+"&batch="+file.batch_id+"&receipt="+file.id}>
          {t("Inspect receipt and checks")}</Link>
        {!locked&&<button type="button" onClick={()=>attach()}>{t("Clear input")}</button>}
      </div>
    </div>:<span>{t("Link an original and verify its working copy to process this operation.")}</span>}
  </div>;
}

// Fetch only the selected batch's receipts. Changing source or row discards the transient picker.
function Picker({job,source,file,show,denied,link,locked}:Props&{link:(file:EvidenceFile)=>void}){
  const t=useText();
  const [batches,set]=useState<Batch[]>(),[id,pick]=useState(file?.batch_id);
  const [error,fail]=useState(false);
  const period=job.period_id;
  const batch=batches?.find(b=>b.id===id)??batches?.[0];
  useEffect(()=>{
    let stale=false;
    pages<Batch>("engagements/"+job.id+"/batches",period).then(items=>{if(!stale)set(items);})
      .catch(e=>{if(!stale){if(deniedAccess(e))denied();else fail(true);}});
    return ()=>{stale=true;};
  },[job.id,period]);
  if(error)return <p role="alert">{t("Could not load batches. Reopen the picker to retry.")}</p>;
  if(!batches)return <p role="status">{t("Loading batches…")}</p>;
  return <div className="evPicker">
    {batch?<label>{t("Batch")}<select name="batch" disabled={locked} value={batch.id} onChange={e=>pick(e.target.value)}>
      {batches.map(b=><option key={b.id} value={b.id}>{b.reference} · {b.source}</option>)}
    </select></label>:<p>{t("Create a batch first to record where the results came from.")}</p>}
    <div className="cBar">
      <button type="button" data-inline-batch disabled={locked} onClick={()=>show({mode:"batch",saved:(_,details)=>{
        const created=details!.batch!;
        set([created,...batches]);pick(created.id);
      }})}>{t("New batch")}</button>
      {batch&&<button type="button" data-inline-upload disabled={locked}
        onClick={()=>show({mode:"upload",batch,accept:source==="nmap"?".xml":".jsonl",
          saved:(_,details)=>link({...details!.receipt!,batch})})}>{t("Upload")} {sources[source].format} {t("results")}</button>}
    </div>
    {batch&&<ReceiptList key={batch.id} {...{batch,source,period,link,denied,locked}}/>}
  </div>;
}

function ReceiptList({batch,source,period,link,denied,locked}:{
  batch:Batch;source:Source;period:string;link:(file:EvidenceFile)=>void;denied:()=>void;locked:boolean;
}){
  const t=useText();
  const [cursor,advance]=useState(""),[page,set]=useState<ReceiptPage>(),[error,fail]=useState(false);
  const [loading,wait]=useState(true);
  useEffect(()=>{
    let stale=false;
    const query=new URLSearchParams({limit:"20"});
    if(cursor)query.set("cursor",cursor);
    api<ReceiptPage>("batches/"+batch.id+"/receipts?"+query,{period}).then(next=>{
      if(stale)return;
      set(prev=>({...next,items:[...(prev?.items??[]),...next.items]}));wait(false);
    }).catch(e=>{if(!stale){if(deniedAccess(e))denied();else fail(true);wait(false);}});
    return ()=>{stale=true;};
  },[batch.id,cursor,period]);
  const items=page?.items.filter(r=>r.batch_id===batch.id&&r.media_type===(source==="nmap"?"application/xml":"application/x-ndjson"));
  return <>
    {items?.length?<label>{t("Saved receipt")}<select name="receipt" disabled={locked} value="" onChange={e=>{
      const row=items.find(r=>r.id===e.target.value);
      if(row)link({...row,batch});
    }}>
      <option value="">{t("Choose a")} {sources[source].format} {t("receipt")}</option>
      {items.map(r=><option key={r.id} value={r.id}>#{r.number} · {r.original_name} · {r.sha256.slice(0,8)}</option>)}
    </select></label>:!loading&&!error&&<p>{t("No matching receipts")} {page?.next_cursor?t("on these pages"):t("in this batch")}.</p>}
    {error?<p role="alert">{t("Receipts unavailable. Reopen the picker to retry.")}</p>:loading?<p role="status">{t("Loading receipts…")}</p>:
      page?.next_cursor&&<button type="button" onClick={()=>{wait(true);advance(page.next_cursor!);}}>{t("Load more receipts")}</button>}
  </>;
}

// The receipt stays linked if preparation fails. Never resubmit automatically after a lost poll.
function CopyStatus({file,job,show,locked,denied}:Props&{file:EvidenceFile}){
  const t=useText();
  const period=job.period_id;
  const key="copy:"+period+":"+file.id;
  const [request,track]=useState(()=>sessionStorage.getItem(key));
  const [checks,set]=useState<Integrity[]>(),[issue,fail]=useState(""),[revision,tick]=useState(0);
  useEffect(()=>{
    let stale=false,timer=0;
    async function poll(){
      try{
        if(request){
          const status=await api<Job>("jobs/"+request,{period});
          if(stale)return;
          if(["queued","leased","waiting"].includes(status.state)){
            timer=window.setTimeout(poll,900);return;
          }
          sessionStorage.removeItem(key);track(null);
          if(status.state!=="done")fail("Copy preparation failed. The original is still linked.");
          return;
        }
        const values=await pages<Integrity>("receipts/"+file.id+"/integrity",period);
        if(!stale)set(values);
      }catch(e){
        if(stale)return;
        if(deniedAccess(e))denied();else fail("Could not verify copy status. Check again.");
      }
    }
    void poll();
    return ()=>{stale=true;clearTimeout(timer);};
  },[file.id,period,key,request,revision]);
  const original=checks?.some(x=>x.copy_kind==="original"&&x.outcome==="verified");
  const ready=original&&checks?.some(x=>x.copy_kind==="working"&&x.outcome==="verified");
  const state=request?"pending":!checks?"checking":ready?"verified":original?"missing":"blocked";
  return <>
    <strong role="status" data-copy-state={state} className="cWarn">
      {t({pending:"Preparing working copy…",checking:"Checking integrity…",verified:"Working copy verified",
        missing:"Processing blocked · Prepare a verified working copy.",blocked:"Processing blocked · Check the original's integrity."}[state])}
    </strong>
    {issue&&<span role="alert">{t(issue)}</span>}
    <div className="cBar">
      {(!request||issue)&&<button type="button" onClick={()=>{fail("");set(undefined);tick(n=>n+1);}}>{t("Check again")}</button>}
      {!locked&&!request&&original&&!ready&&<button type="button" data-inline-copy onClick={()=>show({
        mode:"copy",receipt:file,saved:result=>{
          sessionStorage.setItem(key,result.job!);track(result.job!);set(undefined);fail("");
        }
      })}>{t("Prepare copy")}</button>}
    </div>
  </>;
}

function displayTime(value:string,unknown:string){
  if(!value || !Number.isFinite(Date.parse(value)))return unknown;
  return new Date(value).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB");
}
