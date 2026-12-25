import {useText} from "../../locale";
import {useRef,useState} from "react";
import type {Batch,Receipt,Engagement} from "../../../../../docs/api/contracts";
import {api,Fault,explain} from "../access/api";
import {samples as files} from "../readers/Kit";
import {packages,type Source} from "../readers/library";
import type {EvidenceFile} from "./data";

type Props={job:Engagement;sources:Source[];locked:boolean;lock:(busy:boolean)=>void;
  attach:(files:EvidenceFile[])=>void;denied:()=>void};

type Deposit={batch?:Batch;batchKey:string;key:string;receipts:EvidenceFile[]};

/** Each explicit attempt keeps its keys until acknowledged, including after a partial upload. */
export function TestBatch({job,sources,locked,lock,attach,denied}:Props){
  const t=useText();
  const modal=useRef<HTMLDialogElement>(null);
  const attempt=useRef<Deposit|undefined>(undefined);
  const [busy,wait]=useState(false),[notice,say]=useState("");
  const period=job.period_id;
  async function deposit(){
    if(locked||busy)return;
    lock(true);wait(true);say("Creating test batch…");
    const state:Deposit=attempt.current??={batchKey:crypto.randomUUID(),key:crypto.randomUUID(),receipts:[]};
    const reference="DEMO-"+state.batchKey.slice(0,12);
    try{
      const batch=state.batch??=await api<Batch>("engagements/"+job.id+"/batches",{
        method:"POST",period,key:state.batchKey,body:{reference,source:"Synthetic reader kit",
          precision_kind:"unknown",missing_reason:"Offline examples without a collection time",
          coverage:["Synthetic office examples only"],completeness:"complete"}});
      for(const source of sources.slice(state.receipts.length)){
        say("Depositing "+source+"…");
        const body=new FormData();
        body.append("file",new Blob([files[source].replace(/\r\n/g,"\n")]),"office."+packages[source].format);
        const row=await api<Receipt>("batches/"+batch.id+"/receipts",{method:"POST",period,body,
          key:state.key,version:batch.version+state.receipts.length});
        state.receipts.push({...row,batch});
        state.key=crypto.randomUUID();
      }
      modal.current?.close();
      attach(state.receipts);
      attempt.current=undefined;
    }catch(e){
      if(e instanceof Fault&&["forbidden","not_found","sign_in_required"].includes(e.problem.code))return denied();
      say((state.batch?.reference??reference)+" · "+state.receipts.length+" uploads confirmed. "+explain(e)+
        " Retry here or check Evidence before starting again.");
    }finally{wait(false);lock(false);}
  }
  return <>
    <button type="button" data-test-files disabled={locked} onClick={()=>modal.current?.showModal()}>{t("Link test files")}</button>
    <dialog ref={modal} onCancel={e=>{if(busy)e.preventDefault();}}>
      <h2>{t("Deposit test evidence")}</h2>
      <p><bdi>{job.client_name} / {job.name} · {job.reference}</bdi></p>
      <p>{t("This saves")} {sources.map(s=>"office."+packages[s].format).join(" and ")} {t("in a new batch. Each reader reuses its own file. These originals remain in Evidence even if you leave the draft. Results can appear in reports.")}</p>
      <p>{t("Use only in a dedicated test engagement. For a simulation without deposits, choose Use training samples.")}</p>
      {notice&&<p role="status">{notice}</p>}
      <div className="cBar">
        <button type="button" disabled={busy} onClick={()=>modal.current?.close()}>{t("Close")}</button>
        <button type="button" disabled={locked||busy} data-accept-files className="primary" onClick={deposit}>
          {attempt.current?t("Retry deposit"):t("Deposit in this test engagement")}</button>
      </div>
    </dialog>
  </>;
}
