import {useEffect,useRef,useState,type FormEvent} from "react";
import {useBlocker} from "react-router";
import type {Accepted,Batch,Receipt} from "../../../../../docs/api/contracts";
import {api,Fault,explain} from "../access/api";

type Props={mode:"batch"|"upload"|"copy"; engagement:string; period:string; batch?:Batch; receipt?:Receipt;
  close:()=>void; saved:(result:{batch?:string;receipt?:string;job?:string})=>void};

export function Deposit({mode,engagement,period,batch,receipt,close,saved}:Props) {
  const modal=useRef<HTMLDialogElement>(null);
  const [precision,setPrecision]=useState("unknown");
  const [file,choose]=useState<File>();
  const [dirty,mark]=useState(false), [busy,wait]=useState(false), [error,fail]=useState("");
  const key=useRef(crypto.randomUUID());
  const guard=useBlocker(dirty||busy);
  useEffect(()=>{modal.current?.showModal();},[]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[busy,dirty]);
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&window.confirm("Discard unsaved changes?"))guard.proceed();
      else guard.reset();
    }
  },[guard,busy]);
  function cancel(){if(!busy&&(!dirty||window.confirm("Discard unsaved changes?")))close();}
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const form=new FormData(e.currentTarget);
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
        saved({batch:row.id});
      }else if(mode==="upload"&&batch){
        const row=await api<Receipt>("batches/"+batch.id+"/receipts",{...options,version:batch.version,body:form});
        saved({batch:batch.id,receipt:row.id});
      }else if(receipt){
        const result=await api<Accepted>("receipts/"+receipt.id+"/copies",{...options,body:Object.fromEntries(form)});
        saved({job:result.job_id});
      }
    }catch(err){
      if(err instanceof Fault){
        const code=err.problem.code;
        fail(code==="unsupported_format"?"Check the file content and format. No receipt was issued.":
          code==="invalid"?"Check the fields and use a unique batch reference.":
          code==="version_conflict"?"This batch changed. Close and refresh before uploading again.":explain(err));
      }else fail("Response not confirmed. Retry without changing the form to reuse this request.");
    }finally{wait(false);}
  }
  const title={batch:"New batch",upload:"Deposit original",copy:"Prepare working copy"}[mode];
  return <dialog ref={modal} className="fileDialog" aria-labelledby="depositTitle" onCancel={e=>{e.preventDefault();cancel();}}>
    <form onSubmit={submit} onChange={()=>{mark(true);key.current=crypto.randomUUID();fail("");}}>
      <h2 id="depositTitle">{title}</h2>
      <fieldset disabled={busy}>
      {mode==="batch"?<>
        <div className="filePair"><label>Batch reference<input required maxLength={64} name="reference"/></label>
        <label>External source<input required maxLength={80} name="source"/></label></div>
        <label>Coverage · one item per line<textarea required rows={2} name="coverage"/></label>
        <div className="filePair"><label>Completeness<select name="completeness">
          {["unknown","partial","complete"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Time precision<select name="precision_kind" onChange={e=>setPrecision(e.target.value)}>
          {["unknown","day","hour","minute","second"].map(x=><option key={x}>{x}</option>)}</select></label></div>
        {precision==="unknown"?<label>Why is the observation time unknown?<input name="missing_reason" required maxLength={4000}/></label>:
          <><label>Observed from (UTC)<input name="observed_at" required type="datetime-local" step="1"/></label>
          <label>Until (UTC, optional)<input name="observed_until" type="datetime-local" step="1"/></label>
          <label>Source time zone<input name="observed_zone" required maxLength={64} defaultValue="UTC"/></label></>}
      </>:mode==="upload"?<>
        <p>Batch <strong>{batch?.reference}</strong> · XML, JSONL or CSV up to 16 MiB. Your original is preserved as submitted.</p>
        <label>Choose one file<input required type="file" accept=".xml,.jsonl,.csv" name="file"
          onChange={e=>choose(e.target.files?.[0])}/></label>
        {file&&<p role={file.size&&file.size<=16777216?"status":"alert"}>{file.name} · {file.size.toLocaleString()} bytes
          {!file.size||file.size>16777216?" · Choose a non-empty file within the size limit.":" · Not yet deposited"}</p>}
      </>:<>
        <p>Receipt #{receipt?.number} · {receipt?.original_name}. A new copy will be verified against the original.</p>
        <label>Reason<input required name="reason" maxLength={4000}/></label>
      </>}
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      <div className="fileBar"><button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="primary" disabled={busy||(mode==="upload"&&(!file?.size||file.size>16777216))} type="submit">
          {busy?"Saving…":mode==="batch"?"Create batch":title}</button></div>
    </form>
  </dialog>;
}
