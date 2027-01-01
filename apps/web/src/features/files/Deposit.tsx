import {useText,formatCount,formatTimestamp} from "../../locale";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useBlocker} from "react-router";
import type {Accepted,Batch,Receipt} from "../../../../../docs/api/contracts";
import {api,Fault,explain} from "../access/api";
import {readerSources,sources,type NativeFile,type Source} from "../readers/library";

export type DepositResult={batch?:string;receipt?:string;job?:string};
type Props={native?:NativeFile;mode:"batch"|"upload"|"copy"; engagement:string; period:string; batch?:Batch; receipt?:Receipt;receipts?:Receipt[];
  embedded?:boolean;uploadNext?:boolean;accept?:(typeof sources)[Source]["extension"];close:()=>void;
  saved:(result:DepositResult,details?:{batch?:Batch;receipt?:Receipt})=>void};

// React Router allows one blocker. A containing draft owns its own navigation guard.
function NavigationGuard({dirty,busy}:{dirty:boolean;busy:boolean}){
  const t=useText();
  const guard=useBlocker(dirty||busy);
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&window.confirm(t("Discard unsaved changes?")))guard.proceed();
      else guard.reset();
    }
  },[guard,busy]);
  return null;
}

export function Deposit({native,mode,engagement,period,batch,receipt,receipts,close,saved,embedded,accept,uploadNext}:Props) {
  const t=useText();
  const modal=useRef<HTMLDialogElement>(null);
  const [precision,setPrecision]=useState("unknown");
  const [file,choose]=useState<File|undefined>(mode==="upload"?native?.file:undefined);
  const [duplicate,match]=useState<Receipt>();
  const [invalidLine,setLine]=useState("");
  const [checkedJson,checked]=useState<File>();
  useEffect(()=>{
    if(!file?.name.toLowerCase().endsWith(".json")||file.size>16777216)return;
    let stale=false;
    void file.text().then(raw=>{
      const value=JSON.parse(raw);
      if(!stale&&value&&typeof value==="object"&&
          !("input_spec" in value&&"package_digest" in value&&"defaults" in value))checked(file);
    }).catch(()=>{ /* The server repeats structural and duplicate-key checks. */ });
    return ()=>{stale=true;};
  },[file]);
  const [dirty,mark]=useState(false), [busy,wait]=useState(false), [error,fail]=useState("");
  const key=useRef(crypto.randomUUID());
  const [uncertain,freeze]=useState(false);
  const snapshot=useRef<FormData|null>(null);
  useEffect(()=>{modal.current?.showModal();},[]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[busy,dirty]);
  function cancel(){if(!busy&&(!dirty||window.confirm(t(uncertain?
    "The request may have succeeded. Close and check existing records before trying again?" :"Discard unsaved changes?"))))close();}
  const extensions=accept?(accept===".yaml"?[".yaml",".yml"]:[accept]):[...new Set([...readerSources.map(key=>sources[key].extension),".yml"])];
  const limit=file&&/\.(ya?ml|html|txt|xlsx|json)$/i.test(file.name)?8388608:16777216;
  const invalid=file&&(!file.size||file.size>limit||
    (file.name.toLowerCase().endsWith(".json")&&file!==checkedJson)||
    !extensions.some(ext=>file.name.toLowerCase().endsWith(ext)));
  const hint=native?sources[native.source].name+" "+sources[native.source].format:file&&/\.ya?ml$/i.test(file.name)?"YAML":file?.name.toLowerCase().endsWith(".xml")?"Nmap XML / XML":file?.name.toLowerCase().endsWith(".jsonl")?"Nuclei JSONL / JSONL":
    file?.name.split(".").pop()?.toUpperCase()??"";
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||invalid)return;
    // Only the duplicate confirmation button can start a second deposit.
    if(duplicate&&!uncertain&&!(e.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-duplicate-new"))return;
    // Disabled fields are omitted from FormData. Reuse the original payload on uncertain writes.
    const form=uncertain?snapshot.current!:new FormData(e.currentTarget);
    if(mode==="upload"&&native&&file&&!uncertain)form.set("file",file);
    snapshot.current=form;
    const options={period,key:key.current,method:"POST" as const};
    wait(true);fail("");
    try{
      if(mode==="batch"){
        const body=Object.fromEntries(form) as Record<string,string>;
        for(const field of ["observed_at","observed_until"]){
          if(body[field]) body[field]=new Date(body[field]+"Z").toISOString();
          else delete body[field];
        }
        const row=await api<Batch>("engagements/"+engagement+"/batches",{...options,
          body:{...body,coverage:body.coverage.split("\n").map(x=>x.trim()).filter(Boolean)}});
        saved({batch:row.id},{batch:row});
      }else if(mode==="upload"&&batch){
        // Compare only authorized rows in the pinned batch. A concurrent deposit
        // changes its version and the server rejects the stale write.
        if(file&&!uncertain&&!duplicate&&receipts?.length){
          let hash:string;
          try{
            const bytes=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
            hash=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
          }catch{
            fail("Could not compare the file. Choose it again.");return;
          }
          const previous=receipts.find(row=>row.batch_id===batch.id&&row.sha256===hash);
          if(previous){match(previous);return;}
        }
        const row=await api<Receipt>("batches/"+batch.id+"/receipts",{...options,version:batch.version,body:form});
        saved({batch:batch.id,receipt:row.id},{receipt:row});
      }else if(receipt){
        const result=await api<Accepted>("receipts/"+receipt.id+"/copies",{...options,body:Object.fromEntries(form)});
        saved({job:result.job_id});
      }
    }catch(err){
      if(err instanceof Fault&&!["pending","unavailable"].includes(err.problem.code)){
        freeze(false);
        const code=err.problem.code;
        const issue=err.problem.issues?.find(i=>i.code==="invalid_jsonl");
        setLine(issue?.path.match(/^\/file\/lines\/(\d+)$/)?.[1]??"");
        fail(code==="unsupported_format"?"Check the file content and format. No receipt was issued.":
          code==="invalid"?"Check the fields and use a unique batch reference.":
          code==="version_conflict"?"This batch changed. Close and refresh before uploading again.":explain(err));
      }else{
        freeze(true);
        fail("Response not confirmed. Retry the same request to recover its result.");
      }
    }finally{wait(false);}
  }
  const title={batch:uploadNext?"Upload results · Create a batch first":"New batch",upload:"Upload results",copy:"Prepare working copy"}[mode];
  return <dialog ref={modal} className="fileDialog" aria-labelledby="depositTitle" onCancel={e=>{e.preventDefault();cancel();}}>
    {!embedded&&<NavigationGuard dirty={dirty} busy={busy}/>}
    <form onSubmit={submit} onChange={()=>{mark(true);key.current=crypto.randomUUID();fail("");setLine("");}}>
      <h2 id="depositTitle">{native?t(mode==="batch"?"Describe this export":"Confirm file upload"):t(title)}</h2>
      {native&&<strong><bdi>{sources[native.source].name} · {file?.name??native.file.name}</bdi></strong>}
      <fieldset disabled={busy||uncertain}>
      {mode==="batch"?<>
        <div className="filePair"><label>{t("Batch reference")}<input required maxLength={64} name="reference" defaultValue={native?.file.name.slice(0,64)} placeholder={t("e.g. Office · December")}/></label>
        <label>{t("External source")}<input required maxLength={80} name="source" readOnly={!!native} defaultValue={native?sources[native.source].name:undefined} placeholder={t("e.g. Customer export")}/></label></div>
        <label>{t("Coverage · one item per line")}<textarea required rows={2} name="coverage" placeholder={t("Which systems are covered by these files?")}/></label>
        <div className="filePair"><label>{t("Completeness")}<select name="completeness">
          {["unknown","partial","complete"].map(x=><option key={x} value={x}>{t(x)}</option>)}</select></label>
        <label>{t("Time precision")}<select name="precision_kind" onChange={e=>setPrecision(e.target.value)}>
          {["unknown","day","hour","minute","second"].map(x=><option key={x} value={x}>{t(x)}</option>)}</select></label></div>
        {precision==="unknown"?<label>{t("Why is the observation time unknown?")}<input name="missing_reason" required maxLength={4000}/></label>:
          <><label>{t("Observed from (UTC)")}<input name="observed_at" required type="datetime-local" step="1"/></label>
          <label>{t("Until (UTC, optional)")}<input name="observed_until" type="datetime-local" step="1"/></label>
          <label>{t("Source time zone")}<input name="observed_zone" required maxLength={64} defaultValue="UTC"/></label></>}
      </>:mode==="upload"?<>
        <p>{t("Batch")} <strong>{batch?.reference}</strong> · <bdi>{extensions.join(", ")}</bdi> {t("up to 16 MiB. Your original is preserved as submitted.")}</p>
        {native?<p data-pinned-file>{t(native.source==="nmap"?"Inventory of hosts and services":"Findings for manual review")}</p>:
          <small>{t("Mapped findings support files up to 8 MiB. Use static tables without formulas or links.")}</small>}
        <label>{t(native?"Replace file":"Choose one file")}<input required={!native} type="file" accept={extensions.join(",")} name="file"
          onChange={e=>{match(undefined);choose(e.target.files?.[0]??native?.file);}}/></label>
        {file&&!invalid&&hint==="CSV"&&<p>{t("Asset CSV · use address and status or the headers in your custom profile. Use up, down or unknown. Up to 5,000 rows and 8 MiB for reading. Import KEV in Knowledge.")}</p>}
        {file&&!invalid&&!native&&<p>{t("For findings, choose the published mapping that matches the original tool.")}</p>}
        {file&&<p role={invalid?"alert":"status"}>{file.name} · {formatCount(file.size)} {t("bytes")}
          {invalid?t("· Check the extension and choose a non-empty file within the size limit."):` · ${t("Expected")} ${t(hint)}. ${t("Contents will be checked on upload.")}`}</p>}
      </>:<>
        <p>{t("Receipt #")}{receipt?.number} · {receipt?.original_name}{t(". A new copy will be verified against the original.")}</p>
        <label>{t("Reason")}<input required name="reason" maxLength={4000}/></label>
      </>}
      </fieldset>
      {duplicate&&!uncertain&&<div className="nativeImport">
        <p role="alert">{t("This file matches a receipt in this batch.")} {t("Receipt #")}{duplicate.number} · {formatTimestamp(duplicate.received_at)}</p>
        <button type="button" data-duplicate-reuse disabled={busy}
          onClick={()=>saved({batch:duplicate.batch_id,receipt:duplicate.id},{receipt:duplicate})}>{t("Open existing receipt for reinterpretation")}</button>
      </div>}
      {error&&<p role="alert">{invalidLine?<>{t("Invalid JSONL at line")} <bdi>{invalidLine}</bdi>. {t("Fix the file and upload it again. No receipt was issued.")}</>:t(error)}</p>}
      <div className="fileBar"><button type="button" disabled={busy} onClick={cancel}>{t("Cancel")}</button>
        <button data-duplicate-new={duplicate&&!uncertain?"":undefined} className="primary" disabled={busy||(mode==="upload"&&(!file||invalid))} type="submit">
          {busy?t("Saving…"):uncertain?t("Retry same request"):duplicate?t("Record a new dated receipt"):mode==="batch"?t(native?"Create batch and review file":uploadNext?"Create batch & choose file":"Create batch"):t(title)}</button></div>
    </form>
  </dialog>;
}
