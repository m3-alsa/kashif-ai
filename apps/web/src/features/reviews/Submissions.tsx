import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {findingLabel} from "./findingLabels";
import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {FileCheck2,Save,Send,Eye} from "lucide-react";
import type {Decision,Engagement,Draft,Finding,FrozenItem,Preview,SnapshotView,Submission,SubmissionOverview} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {useResult,short,stamp} from "../findings/data";
import {Feedback,ReviewPanel,useLeaveGuard} from "./ReviewPanel";
import {CompareSubmission} from "./CompareSubmission";
import {verifySubmission} from "./FrozenSources";
import "./submissions.css";

type Scope={id:string;period:string;role:string};
const route=(scope:Scope)=>"engagements/"+scope.id;
const empty={summary:"",gaps:[],items:[],version:0,id:""} satisfies Draft;

export function Submissions({role}:{role:string}){
  const t=useText();
  const [params]=useSearchParams();
  const id=params.get("case")!,period=params.get("period")!;
  const [revoked,mask]=useState(false);
  useEffect(()=>{
    function invalidate(){mask(true);}
    window.addEventListener("live-revoked",invalidate);
    return ()=>window.removeEventListener("live-revoked",invalidate);
  },[]);
  if(revoked)return <p role="alert">{t("Access changed. Refresh to verify your assignment.")}</p>;
  return <Desk scope={{id,period,role}} key={id+period+role}/>;
}

function Desk({scope}:{scope:Scope}){
  const t=useText();
  const [cycle,refresh]=useState(0);
  const [query,go]=useSearchParams();
  const path=route(scope),{period,role}=scope;
  const result=useResult(String(cycle),async signal=>{
    const job=await api<Engagement>(path,{period});
    if(job.id!==scope.id||job.period_id!==period)throw Error();
    const releases=await all<Submission>(path+"/submissions",period,signal);
    return {job,releases:releases.sort((a,b)=>b.number-a.number)};
  });
  if(result.failed)return <p role="alert">{t("Could not verify this assignment.")} <Link to="/engagements">{t("Return to engagements")}</Link></p>;
  if(!result.value)return <p role="status">{t("Checking versions…")}</p>;
  const {job,releases}=result.value;
  const latest=releases[0];
  const canEdit=role==="analyst"&&(!latest||latest.state==="returned");
  const selected=query.has("version")?releases.find(r=>r.id===query.get("version")):canEdit?undefined:latest;
  const switchTo=(id?:string)=>{
    const next=new URLSearchParams(query);
    if(id)next.set("version",id);else next.delete("version");
    go(next);
  };
  if(query.has("version")&&!selected)return <section className="rvCard" data-missing-version="">
    <p role="alert">{t("Submitted version unavailable.")}</p>
    {latest?<button data-show-latest="" onClick={()=>switchTo(latest.id)}>{t("Open latest submission")} · {latest.number}</button>:
      <button onClick={()=>switchTo()}>{t("Submissions")}</button>}
  </section>;
  return <section className="rvDesk">
    <div className="rvBar"><SectionTitle area="submissions">{t("Submissions")}</SectionTitle><span>{job.client_name} / {job.reference} · {job.name}</span>
      {!!releases.length&&<select aria-label={t("Version")} value={selected?.id??""} onChange={e=>switchTo(e.target.value)}>
        {canEdit&&<option value="">{t("Working draft")}</option>}
        {releases.map(r=><option key={r.id} value={r.id}>{t("Version")} {r.number} · {t(r.state)}</option>)}
      </select>}</div>
    {selected?<Frozen key={selected.id} version={selected} previous={releases.find(r=>r.number===selected.number-1)} scope={scope} refresh={()=>refresh(n=>n+1)}/>:
      canEdit?<Editor scope={scope} previous={latest} sent={()=>refresh(n=>n+1)}/>:
      <article className="rvCard"><h2>{t("No submitted version")}</h2><p>{t("Only submitted reports are shared with this role.")}</p></article>}
  </section>;
}

function Overview({data}:{data:SubmissionOverview}){
  const t=useText();
  return <div className="rvOverview">
    <div className="rvStats">{(["assets","services","relations","findings","occurrences"] as const).map(k=>
      <div key={k}><b>{data[k]}</b>{t(k)}</div>)}</div>
    <details open><summary>{t("Scope & exclusions")}</summary>
      <p>{data.scope.limits.join(" · ")}</p><small>{t("Excluded ·")} {data.scope.exclusions.join(" · ")||t("None")}</small></details>
    <details><summary>{t("Activity ·")} {data.tasks.length} {t("tasks,")} {data.operations.length} {t("operations,")} {data.attempts.length} {t("attempts")}</summary>
      <Paged rows={data.tasks}>{pageRows=>pageRows.map(task=><article key={task.id}><strong>#{task.number} · {task.name} · {t(task.state)}</strong>
        <small>{stamp(task.created_at)}</small>
        {data.operations.filter(o=>o.task_id===task.id).map(o=><p key={o.id}>{o.position} · {o.source} · {t(o.state)} {o.reason}
          {data.attempts.filter(a=>a.operation_id===o.id).map(a=>
            <small key={a.id}>{t("Attempt")} {a.number} · {stamp(a.started_at)} · {a.outcome&&t(a.outcome)}</small>)}</p>)}</article>)}</Paged></details>
    <details open><summary>{t("Cited evidence ·")} {data.receipts.length}</summary>
      <Paged rows={data.receipts}>{pageRows=>pageRows.map(r=><article key={r.id}><strong>EV-{String(r.number).padStart(3,"0")} · {r.original_name}</strong>
        <code>{r.sha256}</code></article>)}</Paged></details>
  </div>;
}

function Frozen({version,scope,previous,refresh}:{version:Submission;previous?:Submission;scope:Scope;refresh:()=>void}){
  const t=useText();
  const {period}=scope;
  const path="submissions/"+version.id;
  const {value,failed}=useResult(path,async signal=>{
    const meta=await api<SnapshotView>(path,{period});
    verifySubmission(version,meta.submission);
    const items=await all<FrozenItem>(path+"/items",period,signal);
    const decision=meta.submission.state==="submitted"?undefined:await api<Decision>(path+"/decision",{period});
    if(decision&&decision.accepted!==(version.state==="accepted"))throw Error("Decision changed");
    return {meta,items,decision};
  });
  if(failed)return <p role="alert">{t("Submitted version unavailable.")}</p>;
  if(!value)return <p>{t("Verifying submitted evidence…")}</p>;
  const {meta,items}=value;
  return <div className="rvGrid" data-frozen>
    <article className="rvCard"><h2><FileCheck2/>{t("Version")} {version.number} · {t(meta.submission.state)}</h2>
      <div className="rvScroll"><small>{t("Submitted")} {stamp(version.submitted_at)}</small>
        <code>{version.sha256}</code>
        {meta.blockers.map((problem,i)=><p key={i} role="alert">{t(problem.message)}</p>)}
        {previous&&<CompareSubmission previous={previous} period={period} current={meta} items={items}/>}
        <h3>{t("Executive summary")}</h3><p>{meta.summary}</p>
        <h3>{t("Coverage gaps")}</h3>{meta.gaps.length?meta.gaps.map((g,i)=><p key={i}>{g}</p>):<p>{t("None recorded")}</p>}
        <Overview data={meta.overview}/></div></article>
    <ReviewPanel meta={meta} items={items} decision={value.decision} period={period}
      reviewer={scope.role==="reviewer"} refresh={refresh}/>
  </div>;
}

type Correction={decision:Decision;items:FrozenItem[]};
function Editor({scope,sent,previous}:{scope:Scope;previous?:Submission;sent:()=>void}){
  const t=useText();
  const path=route(scope),{period}=scope;
  const {value,failed}=useResult(path,async signal=>{
    let draft:Draft=empty;
    try{draft=await api<Draft>(path+"/draft",{period});}
    catch(error){if(!(error instanceof Fault&&error.problem.code==="not_found"))throw error;}
    const rows=await all<Finding>(path+"/findings",period,signal);
    let correction:Correction|undefined;
    if(previous){
      const history="submissions/"+previous.id;
      correction={decision:await api<Decision>(history+"/decision",{period}),
        items:await all<FrozenItem>(history+"/items",period,signal)};
    }
    return {draft,rows,correction};
  });
  if(failed)return <p role="alert">{t("Draft unavailable. Refresh to verify access.")}</p>;
  if(!value)return <p>{t("Checking draft…")}</p>;
  return <Work {...value} path={path} period={period} sent={sent}/>;
}

type Props={correction?:Correction;draft:Draft;rows:Finding[];path:string;period:string;sent:()=>void};
function Work({correction,draft,rows,path,period,sent}:Props){
  const t=useText();
  const [saved,commit]=useState(draft);
  const [summary,write]=useState(draft.summary),[notes,note]=useState(draft.gaps.join("\n"));
  const [items,select]=useState(draft.items),[preview,show]=useState<Preview>();
  const [busy,wait]=useState(false),[error,fail]=useState(""),[term,search]=useState("");
  const command=useRef({signature:"",key:""});
  const missing=items.filter(key=>!rows.some(r=>r.id===key));
  const dirty=summary!==saved.summary||notes!==saved.gaps.join("\n")||items.join()!==saved.items.join();
  useLeaveGuard(busy,dirty);
  async function perform(action:"draft"|"preview"|"submissions"){
    if(busy)return;
    wait(true);fail("");
    try{
      const target=path+"/"+action;
      if(action==="preview"){
        show(await api<Preview>(target,{period}));return;
      }
      const body=action==="draft"?{summary:summary.trim(),items,gaps:notes.split("\n").map(s=>s.trim()).filter(Boolean)}
        :{preview_id:preview!.preview_id};
      const signature=JSON.stringify([action,saved.version,body]);
      if(signature!==command.current.signature)command.current={signature,key:crypto.randomUUID()};
      const options={period,key:command.current.key,version:saved.version,body};
      if(action==="draft"){
        const result=await api<Draft>(target,{...options,method:"PUT"});
        commit(result);write(result.summary);note(result.gaps.join("\n"));select(result.items);show(undefined);
      }else{
        await api<Submission>(target,{...options,method:"POST"});sent();
      }
    }catch(e){
      if(e instanceof Fault){
        command.current={key:"",signature:""};show(undefined);
        fail(e.problem.code==="version_conflict"?"Draft changed elsewhere. Copy your changes before refreshing.":
          action==="submissions"?"Preview expired or evidence changed. Review a fresh preview before submitting.":
          "Could not save or verify this draft. Check access and the selected records.");
      }else fail("No confirmation received. Retry without changes to verify this request.");
    }finally{wait(false);}
  }
  const filtered=rows.filter(r=>r.title.toLowerCase().includes(term.trim().toLowerCase()));
  return <>
    {error&&<div role="alert">{t(error)}</div>}
    <div className="rvGrid">
      <article className="rvCard">
        <h2>{t("Working draft")} <small>{dirty?t("Unsaved"):saved.version?t("Saved · v")+saved.version:t("New")}</small></h2>
        <div className="rvScroll rvEdit">
          {correction&&<Feedback {...correction}/>}
          <label>{t("Executive summary")}<textarea data-summary value={summary} disabled={busy||!!preview} rows={6}
            maxLength={4000} placeholder={t("Summarize the verified findings and their impact.")} onChange={e=>write(e.target.value)}/></label>
          <label>{t("Coverage gaps")}<textarea value={notes} disabled={busy||!!preview} rows={3}
            placeholder={t("One limitation per line")} onChange={e=>note(e.target.value)}/></label>
          <small>{items.length} {items.length===1?t("finding"):t("findings")} {t("selected ·")} {summary.length} {t("/ 4000 characters")}</small>
          {!!missing.length&&<button onClick={()=>select(items.filter(k=>!missing.includes(k)))}>{t("Remove")} {missing.length} {t("unavailable findings")}</button>}
        </div>
        <div className="rvActions">{preview?<button disabled={busy} onClick={()=>show(undefined)}>{t("Return to editor")}</button>:<>
          <button data-save-draft disabled={busy||!dirty||!summary.trim()||!!missing.length} onClick={()=>perform("draft")}><Save/>{t("Save draft")}</button>
          <button data-preview-draft className="rvPrimary" disabled={busy||dirty||!saved.version||!items.length||!!missing.length}
            onClick={()=>perform("preview")}><Eye/>{t("Preview")}</button></>}</div>
      </article>
      {preview?<article className="rvCard">
        <h2>{t("Submission preview")} <small>{t("Expires")} {stamp(preview.expires_at)}</small></h2>
        <div className="rvScroll">
          {preview.issues.map((issue,i)=><p role="alert" key={i}>{issue.code==="report_budget"?
            t("Reduce the selected findings or the amount of evidence cited in this report."):t(issue.message)}</p>)}
          <Overview data={preview.overview}/>
          <details><summary>{t("Selected findings")}</summary>{preview.selected.map(r=>
            <p key={r.id}><bdi>{r.title}</bdi> · {findingLabel(r,t)}</p>)}</details>
        </div>
        <div className="rvActions"><span>{t("Reviewer ·")} {preview.overview.reviewer||t("No reviewer assigned")}</span>
          <button data-submit-draft className="rvPrimary" disabled={busy||!!preview.issues.length}
            onClick={()=>perform("submissions")}><Send/>{t("Submit version")}</button></div>
      </article>:<article className="rvCard">
        <h2>{t("Findings")} <small>{items.length} / {rows.length} {t("selected")}</small></h2>
        {rows.length>0&&<progress className="selectedItems" aria-label={t("selected")} value={items.length} max={rows.length}/>}
        <input aria-label={t("Filter findings")} type="search" placeholder={t("Filter findings…")} value={term} onChange={e=>search(e.target.value)}/>
        <div className="rvScroll">{filtered.map(r=>
          <label className="rvRow" key={r.id}><input type="checkbox" data-include checked={items.includes(r.id)}
            disabled={busy||items.length>=500&&!items.includes(r.id)} onChange={e=>select(e.target.checked?[...items,r.id]:items.filter(k=>k!==r.id))}/>
            <span><bdi>{r.title}</bdi><small>{findingLabel(r,t)} · <bdi>{short(r.id)}</bdi></small></span></label>)}
          {!filtered.length&&<p>{t("No matching findings.")}</p>}</div>
        <div className="rvActions">
          <button disabled={busy} onClick={()=>select([])}>{t("Clear")}</button>
          <button disabled={busy} onClick={()=>select(rows.filter(r=>r.verdict==="confirmed").slice(0,500).map(r=>r.id))}>
            {rows.filter(r=>r.verdict==="confirmed").length>500?t("Select first 500 confirmed"):t("Select confirmed")}</button>
        </div>
      </article>}
    </div>
  </>;
}
