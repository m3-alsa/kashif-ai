import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Play} from "lucide-react";
import type {Accepted,Job,Profile,Reader,Reading,Receipt} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {compatible,isSource,label,nativeSources,pages,sources,type Source} from "../readers/library";

type Choice={source:string;profile:Profile;name:string};
type Props={preferred?:string;receipt:Receipt;period:string;row?:Reading;source:Source;verified:boolean;
  revision:number;blocked:boolean;queued:(job:string)=>void;refresh:()=>void;lock:(busy:boolean)=>void};
type Intent={copyKey?:string;copyJob?:string;readKey:string;body:{profile_version_id:string;reason:string;context_id?:string}};

async function available(source:Source,size:number){
  const readers=(await pages<Reader>("readers")).filter(r=>r.active&&isSource(r.source)&&sources[r.source].media===sources[source].media);
  const options=await Promise.all(readers.map(async r=>
    (await pages<Profile>("readers/"+r.id+"/versions"))
      .filter(p=>p.state==="published"&&compatible(r.source as Source,p)&&p.input_spec.max_bytes>=size)
      .map(profile=>({name:r.name,profile,source:r.source}))));
  return options.flat();
}

/** Pin the chosen revision, receipt and both request keys across a lost response.
 * The worker verifies the copy before reading. Applying results is a separate human decision. */
export function ReadAction({preferred,receipt,source,period,row,verified,blocked,queued,refresh,lock,revision}:Props){
  const t=useText();
  const [profiles,offer]=useState<Choice[]>(),[choice,choose]=useState(""),[reason,note]=useState("");
  const [status,say]=useState(""),[error,fail]=useState(""),[attempt,reload]=useState(0);
  const [intent,keep]=useState<Intent>();
  const active=useRef(false);
  const live=useRef(true);
  // Only suggest the exact published revision that produced the previous failure.
  const retryId=row?.state==="failed"&&row.issues.some(i=>i.code==="row_limit")?row.profile_version_id:undefined;
  useEffect(()=>{
    live.current=true;
    return ()=>{live.current=false;if(active.current)lock(false);};
  },[lock]);
  useEffect(()=>{
    let stale=false;
    // Never switch a pending request to a newly published reader during a refresh.
    if(intent||active.current)return;
    offer(undefined);
    available(source,receipt.size_bytes).then(items=>{
      if(stale)return;
      // A labelled native batch must never default to a mapping for the same media type.
      const native=nativeSources.find(key=>key===preferred?.toLowerCase());
      const candidates=native?items.filter(item=>item.source===native):items;
      offer(items);
      choose(current=>current
        ?items.some(p=>p.profile.id===current)?current:""
        :items.find(p=>p.profile.id===retryId)?.profile.id??(candidates.length===1?candidates[0].profile.id:""));
    }).catch(e=>{if(!stale)fail(explain(e));});
    return ()=>{stale=true;};
  },[source,receipt.size_bytes,attempt,revision,retryId,preferred]);
  const selected=profiles?.find(p=>p.profile.id===choice);
  const path="receipts/"+receipt.id;
  async function start(){
    if(blocked||active.current||!reason.trim()||!selected)return;
    const request:Intent=intent??{copyKey:verified?undefined:crypto.randomUUID(),readKey:crypto.randomUUID(),
      body:{profile_version_id:choice,reason:reason.trim(),...(row&&!row.input_id?{context_id:row.context_id}:{})}};
    active.current=true;lock(true);fail("");
    let checking=false;
    try{
      if(request.copyKey){
        say("Preparing a verified copy…");
        if(!request.copyJob){
          const copy=await api<Accepted>(path+"/copies",{period,method:"POST",key:request.copyKey,body:{reason:request.body.reason}});
          request.copyJob=copy.job_id;
        }
        checking=true;
        const until=Date.now()+60000;
        while(live.current){
          const job=await api<Job>("jobs/"+request.copyJob,{period});
          if(!live.current)return;
          if(job.state==="done")break;
          if(!["queued","leased","waiting"].includes(job.state)){
            keep(undefined);fail("Copy unavailable. Review the integrity checks before retrying.");refresh();return;
          }
          if(Date.now()>until){
            keep(request);fail("The copy is still queued. Check again to continue with the same job.");return;
          }
          await new Promise(resolve=>setTimeout(resolve,900));
        }
        if(!live.current)return;
        checking=false;
        refresh();
      }
      say("Submitting the file for reading…");
      const job=await api<Accepted>(path+"/readings",{period,method:"POST",key:request.readKey,body:request.body});
      if(live.current){keep(undefined);note("");queued(job.job_id);}
    }catch(e){
      if(!live.current)return;
      if(e instanceof Fault&&[401,403,404].includes(e.status)){
        keep(undefined);fail("Access or file unavailable. Reopen the engagement.");refresh();
      }else if(checking||!(e instanceof Fault)||e.status>=500||["pending","unavailable","rate_limited"].includes(e.problem.code)){
        keep(request);fail("Could not confirm progress. Retry the same request to check its outcome.");
      }else{
        keep(undefined);
        fail(e.problem.code==="invalid_transition"?"Check the file and published reader, then reload.":explain(e));
      }
    }finally{
      active.current=false;
      if(live.current){say("");lock(false);}
    }
  }
  const info=sources[source];
  return <div className="readAction">
    {profiles?.length?<div className="readForm">
      <label>{info.format} {t("reader")}<select data-profile-choice="" disabled={!!intent||!!status}
        value={choice} onChange={e=>choose(e.target.value)}>
        <option value="">{t("Choose a published reader")}</option>
        {profiles.map(({name,profile:p})=>{
          const sections=p.defaults.find(item=>item.key==="sections")?.value;
          const tool=p.defaults.find(item=>item.key==="tool")?.value;
          return <option key={p.id} value={p.id}>{name} · r{p.revision}{sections?" · "+t(label(sections)):""} · {tool?tool+" · "+t("Findings"):p.reader_release}</option>;
        })}
      </select></label>
      <label>{t("Reason")}<input data-read-reason="" placeholder={t("Why read this file?")} maxLength={4000}
        disabled={!!intent||!!status} value={reason} onChange={e=>note(e.target.value)}/></label>
      <button data-start-reading="" className="primary" disabled={blocked||!selected||!reason.trim()||!!status} onClick={start}>
        <Play/> {intent?t("Resume request"):!verified?t("Prepare & read"):row?.input_id?t("Read independently"):row?t("Read again"):t("Read file")}
      </button>
      <small role="status">{t(status||(verified?"Verified copy ready.":"A working copy will be verified first."))} {t("Review and apply the results separately.")}</small>
    </div>:profiles?<p>{t("No published")} {t(info.name)} {t("reader fits this file. Ask a manager to check the reader and size limit in File readers.")}</p>:
      !error&&<p role="status">{t("Checking published readers…")}</p>}
    {error&&<p role="alert">{t(error)}</p>}
    {!profiles?.length&&(error||profiles)&&<button onClick={()=>{fail("");offer(undefined);reload(n=>n+1);}}>{t("Check readers again")}</button>}
  </div>;
}
