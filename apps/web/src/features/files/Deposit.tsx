import {useEffect,useRef,useState,type FormEvent} from "react";
import {useBlocker} from "react-router";
import type {Accepted,Batch,Receipt} from "../../../../../docs/api/contracts";
import {api,Fault,explain} from "../access/api";

export type DepositResult={batch?:string;receipt?:string;job?:string};
type Props={mode:"batch"|"upload"|"copy"; engagement:string; period:string; batch?:Batch; receipt?:Receipt;
  embedded?:boolean;uploadNext?:boolean;accept?:".xml"|".jsonl";close:()=>void;
  saved:(result:DepositResult,details?:{batch?:Batch;receipt?:Receipt})=>void};

// React Router allows one blocker. A containing draft owns its own navigation guard.
function NavigationGuard({dirty,busy}:{dirty:boolean;busy:boolean}){
  const guard=useBlocker(dirty||busy);
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&window.confirm("Discard unsaved changes?"))guard.proceed();
      else guard.reset();
    }
  },[guard,busy]);
  return null;
}

export function Deposit({mode,engagement,period,batch,receipt,close,saved,embedded,accept,uploadNext}:Props) {
  const modal=useRef<HTMLDialogElement>(null);
  const [precision,setPrecision]=useState("unknown");
  const [file,choose]=useState<File>();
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
  function cancel(){if(!busy&&(!dirty||window.confirm(uncertain?
    "The request may have succeeded. Close and check existing records before trying again?":"Discard unsaved changes?")))close();}
  const invalid=file&&(!file.size||file.size>16777216||
    !(accept?[accept]:[".xml",".jsonl",".csv"]).some(ext=>file.name.toLowerCase().endsWith(ext)));
  const hint=file?.name.toLowerCase().endsWith(".xml")?"Nmap XML":
    file?.name.toLowerCase().endsWith(".jsonl")?"Nuclei JSONL":"CSV · storage only";
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||invalid)return;
    // Disabled fields are omitted from FormData. Reuse the original payload on uncertain writes.
    const form=uncertain?snapshot.current!:new FormData(e.currentTarget);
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
    <form onSubmit={submit} onChange={()=>{mark(true);key.current=crypto.randomUUID();fail("");}}>
      <h2 id="depositTitle">{title}</h2>
      <fieldset disabled={busy||uncertain}>
      {mode==="batch"?<>
        <div className="filePair"><label>Batch reference<input required maxLength={64} name="reference" placeholder="e.g. Office · December"/></label>
        <label>External source<input required maxLength={80} name="source" placeholder="e.g. Customer export"/></label></div>
        <label>Coverage · one item per line<textarea required rows={2} name="coverage" placeholder="Which systems are covered by these files?"/></label>
        <div className="filePair"><label>Completeness<select name="completeness">
          {["unknown","partial","complete"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Time precision<select name="precision_kind" onChange={e=>setPrecision(e.target.value)}>
          {["unknown","day","hour","minute","second"].map(x=><option key={x}>{x}</option>)}</select></label></div>
        {precision==="unknown"?<label>Why is the observation time unknown?<input name="missing_reason" required maxLength={4000}/></label>:
          <><label>Observed from (UTC)<input name="observed_at" required type="datetime-local" step="1"/></label>
          <label>Until (UTC, optional)<input name="observed_until" type="datetime-local" step="1"/></label>
          <label>Source time zone<input name="observed_zone" required maxLength={64} defaultValue="UTC"/></label></>}
      </>:mode==="upload"?<>
        <p>Batch <strong>{batch?.reference}</strong> · {accept??"XML, JSONL or CSV"} up to 16 MiB. Your original is preserved as submitted.</p>
        <label>Choose one file<input required type="file" accept={accept??".xml,.jsonl,.csv"} name="file"
          onChange={e=>choose(e.target.files?.[0])}/></label>
        {file&&<p role={invalid?"alert":"status"}>{file.name} · {file.size.toLocaleString()} bytes
          {invalid?" · Check the extension and choose a non-empty file within the size limit.":` · Expected ${hint}. Contents will be checked on upload.`}</p>}
      </>:<>
        <p>Receipt #{receipt?.number} · {receipt?.original_name}. A new copy will be verified against the original.</p>
        <label>Reason<input required name="reason" maxLength={4000}/></label>
      </>}
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      <div className="fileBar"><button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="primary" disabled={busy||(mode==="upload"&&(!file||invalid))} type="submit">
          {busy?"Saving…":uncertain?"Retry same request":mode==="batch"?(uploadNext?"Create batch & choose file":"Create batch"):title}</button></div>
    </form>
  </dialog>;
}
