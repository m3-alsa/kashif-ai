import {useEffect,useState} from "react";
import {useBlocker} from "react-router";
import type {Engagement,ReaderProposal} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {packages,pages,compatible,label,type Source,type Session} from "./library";
import {Sample,useSave} from "./Editor";
import {ResultMapping} from "./ResultMapping";
import {examples,preview,suggest} from "./proposalSample";

type Props={source:Source;session:Session;refresh:()=>void};

function ProposalForm({source,session,refresh,proposal,job,close}:Props&{
  proposal?:ReaderProposal;job?:Engagement;close:()=>void;
}){
  const t=useText();
  const initial=proposal?.settings??packages[source];
  const [value,set]=useState(initial),[text,sample]=useState(""),[reason,note]=useState("");
  const manager=session.user.role==="manager";
  const editable=!manager&&(!proposal||["draft","returned"].includes(proposal.state));
  const {submit,disabled,notice}=useSave({period:manager?session.period_id:job!.period_id,saved:refresh});
  const dirty=value!==initial||!!reason||!!text;
  const blocker=useBlocker(dirty||disabled);
  useEffect(()=>{
    if(blocker.state==="blocked"){
      if(!disabled&&window.confirm(t("Discard unsaved changes?")))blocker.proceed();
      else blocker.reset();
    }
  },[blocker,disabled,t]);
  useEffect(()=>{
    if(!dirty&&!disabled)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,disabled]);
  const rows=examples(text);
  const base="reader-proposals/"+proposal?.id;
  const allowed=compatible(source,value);
  const named=value.defaults.find(o=>o.key==="tool")?.value.toLowerCase()!=="example tool";
  function save(send:boolean){
    if(!editable||!allowed||!job||(send&&!named))return;
    void submit({action:proposal?"editReaderProposal":"createReaderProposal",
      path:proposal?base:"engagements/"+job.id+"/reader-proposals",method:proposal?"PUT":"POST",
      version:proposal?.version,body:{settings:value,submit:send,source}});
  }
  function review(decision:"publish"|"return"){
    if(!manager||proposal?.state!=="submitted"||!reason.trim())return;
    void submit({action:"reviewReaderProposal",path:base+"/review",method:"POST",
      version:proposal.version,body:{decision,reason:reason.trim()}});
  }
  const old=Object.fromEntries((manager?packages[source]:initial).defaults.map(p=>[p.key,p.value]));
  const current=Object.fromEntries(value.defaults.map(p=>[p.key,p.value]));
  const changed=[...new Set([...Object.keys(old),...Object.keys(current)])].filter(k=>old[k]!==current[k]);
  return <section className="proposalForm">
    <div className="rLine"><h3>{job?.reference??t("Review proposal")}</h3>
      <button disabled={disabled} onClick={()=>{if(!dirty||window.confirm(t("Discard unsaved changes?")))close();}}>{t("Close")}</button></div>
    {proposal?.reason&&<p>{t("Decision reason")} · <bdi>{proposal.reason}</bdi></p>}
    {editable?<><label>{t("Private sample")}
      <textarea data-proposal-sample rows={4} dir="auto" maxLength={8192} disabled={disabled} value={text}
        placeholder={t("address,code,name,severity\nhost.test,A1,Review,high")} onChange={e=>sample(e.target.value)}/>
      <small>{t("Paste up to five JSON records or simple rows with headers. For other formats use the field paths as headers. Sample values stay in this tab.")}</small>
    </label>
    <div className="actions">
      <button data-suggest-mapping disabled={!rows.length||disabled} onClick={()=>set(suggest(value,rows[0]))}>{t("Suggest mapping")}</button>
      <button disabled={disabled} onClick={()=>sample("")}>{t("Clear sample")}</button>
    </div>
    {text&&!rows.length&&<p role="alert">{t("Check the sample rows and headers.")}</p>}
    <ResultMapping source={source} value={value} set={set} disabled={disabled}/>
    {rows.length>0&&<section aria-live="polite"><h4>{t("Sample preview")}</h4>
      {rows.map((row,index)=>{
        const {level,missing}=preview(row,value);
        return <p key={index} data-preview-level={level??"invalid"}>{index+1} · {level?t(label(level)):
          missing.map(k=>t(label(k))).join(" / ")}</p>;
      })}
      <small>{t("Checks required fields, port and severity only. The isolated reader validates the saved file.")}</small>
    </section>}</>:<Sample source={source} value={value}/>}
    {changed.length>0&&<div className="proposalDiff">
      <strong>{manager?t("Changes from template"):t("Mapping changes")}</strong>
      {changed.map(k=><div key={k}><span>{t(label(k))}</span><del><bdi>{old[k]??"—"}</bdi></del>
        <ins><bdi>{current[k]??"—"}</bdi></ins></div>)}
    </div>}
    {editable&&!named&&<small>{t("Replace the example tool name before submitting for review.")}</small>}
    {editable&&<div className="actions">
      <button data-proposal-save disabled={!allowed||disabled} onClick={()=>save(false)}>{t("Save draft")}</button>
      <button data-proposal-submit className="primary" disabled={!allowed||!named||disabled} onClick={()=>save(true)}>{t("Submit for review")}</button>
    </div>}
    {manager&&proposal?.state==="submitted"&&<>
      <label>{t("Decision reason")}<textarea data-review-reason required maxLength={4000} value={reason}
        disabled={disabled} onChange={e=>note(e.target.value)}/></label>
      <div className="actions">
        <button disabled={disabled||!reason.trim()} onClick={()=>review("return")}>{t("Request changes")}</button>
        <button data-review-publish className="primary" disabled={disabled||!allowed||!reason.trim()}
          onClick={()=>review("publish")}>{t("Publish as new reader")}</button>
      </div>
    </>}
    {notice}
  </section>;
}

export function Proposals(props:Props){
  const {session,source}=props;
  const t=useText(),manager=session.user.role==="manager";
  const [items,list]=useState<ReaderProposal[]>(),[jobs,cases]=useState<Engagement[]>([]);
  const [active,open]=useState<{job?:Engagement;proposal?:ReaderProposal}>();
  const [failed,fail]=useState(false),[tick,reload]=useState(0);
  useEffect(()=>{
    let stale=false;
    fail(false);
    void Promise.all([pages<ReaderProposal>("reader-proposals"),manager?Promise.resolve([]):pages<Engagement>("engagements")])
      .then(([rows,jobs])=>{
        if(stale)return;
        list(rows.filter(row=>row.source===source));
        cases(jobs.filter(j=>j.status==="active"));
      }).catch(()=>{if(!stale)fail(true);});
    return ()=>{stale=true;};
  },[source,manager,tick]);
  function saved(){
    open(undefined);list(undefined);reload(x=>x+1);
    if(manager)props.refresh();
  }
  return <details className="box proposalPanel" data-proposal-panel>
    <summary>{t("Reader proposals")} · {items?.length??"…"}</summary>
    {failed?<p role="alert">{t("Revision unavailable or changed. Reload the library.")}</p>:
      active?<ProposalForm {...props} {...active} refresh={saved} close={()=>open(undefined)}/>:
      items&&<>
        {!manager&&<label>{t("New proposal")}
          <select value="" data-proposal-case onChange={e=>{
            const job=jobs.find(j=>j.id===e.target.value);
            if(job)open({job});
          }}><option value="">{t("Choose an active engagement")}</option>
            {jobs.map(job=><option key={job.id} value={job.id}>{job.reference} · {job.name}</option>)}
          </select></label>}
        {items.map(proposal=>{
          const job=jobs.find(j=>j.period_id===proposal.assignment_id);
          return <div className="rLine" key={proposal.id} data-proposal-state={proposal.state}>
            <span><bdi>{proposal.settings.defaults.find(p=>p.key==="tool")?.value}</bdi> · {job?.reference??proposal.engagement_id.slice(0,8)} · {t(label(proposal.state))}</span>
            <button data-proposal-open disabled={!manager&&!job} onClick={()=>open({proposal,job})}>{t("Open")}</button>
          </div>;
        })}
      </>}
  </details>;
}
