import {useText} from "../../locale";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {useBlocker} from "react-router";
import {History,Undo2} from "lucide-react";
import type {Finding,MatchView,Occurrence,Verdict,VerdictView,EnrichmentView,Reference as Revision} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {short,stamp,useResult,type Reference} from "./data";

type Judgement=VerdictView;
type Event=MatchView;
type Props={row:Finding;scope:Reference;occurrence:Occurrence;analyst:boolean;reload:()=>void;children:ReactNode};
type Mode="evidence"|"verdict"|"match"|"history"|"analysis";
const names={evidence:"Evidence",verdict:"Verdict",match:"Match",analysis:"Analysis",history:"History"};
const options:Verdict["verdict"][]=["confirmed","potential","false_positive","inconclusive"];

/** One visible panel owns the navigation guard and the pending write key. */
export function Review({row,scope,occurrence,analyst,reload,children}:Props){
  const t=useText();
  const [term,search]=useState("");
  const [mode,setMode]=useState<Mode>("evidence");
  const [reason,explain]=useState(""), [verdict,judge]=useState(""), [action,choose]=useState("");
  const [partner,select]=useState(""),[previous,restore]=useState<Event>();
  const [busy,wait]=useState(false), [error,fail]=useState("");
  const intent=useRef({key:"",body:""});
  const dirty=!!(reason||partner||verdict||previous||action);
  const guard=useBlocker(busy||dirty);
  const discard=()=>window.confirm(t("Discard this unsaved review?"));
  useEffect(()=>{
    if(guard.state==="blocked"){
      if(!busy&&discard())guard.proceed();else guard.reset();
    }
  },[guard,busy]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);
  const root="findings/"+row.id;
  const suffix="?engagement_id="+scope.caseId;
  const {value,failed}=useResult(mode,async signal=>{
    if(mode==="evidence"||mode==="verdict"||mode==="analysis")return;
    const [events,history,items]=await Promise.all([
      all<Event>(root+"/matches"+suffix,scope.period,signal),
      all<Judgement>(root+"/decisions"+suffix,scope.period,signal),
      mode==="match"?all<Finding>("engagements/"+scope.caseId+"/findings",scope.period,signal):[]
    ]);
    return {events,history,items:items.filter(item=>item.id!==row.id &&
      item.asset_id===row.asset_id&&item.service_id===row.service_id)};
  });
  const log=useResult(mode,signal=>mode==="analysis"?
    all<EnrichmentView>(root+"/enrichments"+suffix,scope.period,signal):Promise.resolve([]));
  const lookup=useResult(mode+term,async signal=>{
    if(mode!=="analysis"||!analyst||!term)return [];
    const refs=await all<Revision>("knowledge/revisions?q="+encodeURIComponent(term),scope.period,signal);
    const newest=new Map<string,Revision>();
    for(const ref of refs){
      const k=ref.source+"/"+ref.external_key;
      if((newest.get(k)?.revision??0)<ref.revision)newest.set(k,ref);
    }
    return [...newest.values()].filter(ref=>ref.action!=="withdraw");
  });
  const chosen=lookup.value?.find(item=>item.id===partner);
  const other=value?.items.find(r=>r.id===partner);
  const right=previous?.right_finding_id??other?.id;
  const rightVersion=previous?.after.right_version??other?.version;
  const ready=mode==="analysis"?!!chosen:mode==="verdict"?!!verdict:!!(action&&right&&rightVersion);
  function switchTo(next:Mode,event?:Event,operation=""){
    if(busy||dirty&&!discard())return;
    search("");setMode(next);restore(event);choose(operation);select("");judge("");explain("");fail("");
    intent.current={key:"",body:""};
  }
  async function submit(){
    if(!analyst||busy||!ready||!reason.trim())return;
    const judgement=mode==="verdict";
    const body=mode==="analysis"?{revision_id:partner,explanation:reason.trim()}:judgement?{occurrence_id:occurrence.id,verdict,reason:reason.trim()}:
      {right_id:right,right_version:rightVersion,action,reason:reason.trim(),
        ...(action==="undo"?{previous_id:previous?.id}:{})};
    const signature=JSON.stringify(body);
    if(intent.current.body!==signature)intent.current={body:signature,key:crypto.randomUUID()};
    wait(true);fail("");
    try{
      await api(root+(mode==="analysis"?"/enrichments":judgement?"/decisions":"/matches"),{method:"POST",period:scope.period,
        key:intent.current.key,version:row.version,body});
      reload();
    }catch(err){
      if(err instanceof Fault){
        intent.current={key:"",body:""};
        fail("Decision not saved. Verify the selected evidence and refresh before retrying.");
      }else fail("Response not confirmed. Retry unchanged to check the same request.");
      wait(false);
    }
  }
  return <>
    <div className="frReviewTabs" role="group" aria-label={t("Finding review")}>
      {(Object.keys(names) as Mode[]).filter(key=>analyst||key==="history"||key==="analysis"||key==="evidence").map(key=>
        <button data-mode={key} key={key} aria-pressed={mode===key} disabled={busy}
          onClick={()=>switchTo(key)}>{t(names[key])}</button>)}
    </div>
    {mode==="evidence"?children:mode==="history"?
      <section data-history><h3><History/> {t("Technical decisions")}</h3>
        {failed?<p role="alert">{t("Could not verify history.")}</p>:!value?<p>{t("Checking history…")}</p>:<>
          {!value.history.length&&<small>{t("No verdict recorded yet.")}</small>}
          {value.history.map(item=><article key={item.id} className="frDecision">
            <strong>{t(item.previous.replace("_"," "))} → {t(item.verdict.replace("_"," "))}</strong>
            <small>v{item.revision} · {stamp(item.decided_at)} {t("· Analyst")} {short(item.actor_id)}</small>
            <p><bdi>{item.reason}</bdi></p>
            <small>{t("Occurrence")} {short(item.occurrence_id)} · {item.sources.length} {item.sources.length===1?t("record"):t("records")}</small>
            <details><summary>{t("Evidence references")}</summary>{item.sources.map(id=><code key={id}>{id}</code>)}</details>
          </article>)}
          <h3>{t("Match history")}</h3>
          {!value.events.length&&<small>{t("No match recorded yet.")}</small>}
          {value.events.map(event=>{
            const primary=analyst&&event.left_finding_id===row.id;
            const current=primary&&event.after.left_version===row.version;
            const attached=primary&&event.after.linked&&
              value.events.find(e=>e.right_finding_id===event.right_finding_id)?.id===event.id;
            return <article key={event.id} className="frDecision">
              <strong>{t(event.action)} · {short(event.left_finding_id)} / {short(event.right_finding_id)}</strong>
              <small>{stamp(event.decided_at)} · {event.before.linked?t("Joined"):t("Separate")} → {event.after.linked?t("Joined"):t("Separate")}</small>
              <p><bdi>{event.reason}</bdi></p>
              <small>{t("Versions")} {event.before.left_version} / {event.before.right_version} → {event.after.left_version} / {event.after.right_version}</small>
              {(current||attached)&&<div className="frLine">
                {current&&event.action!=="undo"&&<button data-undo onClick={()=>switchTo("match",event,"undo")}><Undo2/> {t("Undo")}</button>}
                {attached&&<button data-separate onClick={()=>switchTo("match",event,"separate")}>{t("Separate")}</button>}
              </div>}
            </article>;
          })}
        </>}
      </section>:
      <section className="frReview">
        {mode==="analysis"?<>
          <h3>{t("Reference assessment")}</h3><p>{row.priority&&row.priority_reason===`P${row.priority} from confirmed source severity. Asset importance breaks ties only.`
            ?<>P{row.priority} {t("from confirmed source severity. Asset importance breaks ties only.")}</>:t(row.priority_reason||"")}</p>
          {analyst&&<><form className="frLine" onSubmit={e=>{
            e.preventDefault();select("");search(String(new FormData(e.currentTarget).get("term")).trim());
          }}><input aria-label={t("Reference ID")} name="term" required minLength={4} maxLength={120}
            placeholder={t("CVE identifier")} disabled={busy}/><button disabled={busy}>{t("Find")}</button></form>
          {term&&(lookup.failed?<p role="alert">{t("Could not verify current references.")}</p>:!lookup.value?<small>{t("Checking…")}</small>:
            <select data-reference aria-label={t("Local revision")} value={partner} disabled={busy} onChange={e=>select(e.target.value)}>
              <option value="">{lookup.value.length?t("Choose a revision"):t("No published reference")}</option>
              {lookup.value.map(r=><option value={r.id} key={r.id}>{r.source} · {r.external_key} · v{r.revision}</option>)}
            </select>)}
          {chosen&&<details open><summary>{t("Review reference fields")}</summary>
            <small>{t("Reference severity ·")} {chosen.values.find(v=>v.key==="severity")?.value||t("Unknown")}</small>
            {chosen.values.filter(v=>v.value).map(v=><p key={v.key}><b>{v.key}</b> · {v.value}</p>)}</details>}
          </>}
          {log.failed?<p role="alert">{t("Could not verify history.")}</p>:log.value?.length===0?<small>{t("No reference linked.")}</small>:
            log.value?.map(item=><article className="frDecision" key={item.id} data-enrichment>
              <strong>{item.external_key} · v{item.revision} · {item.priority?"P"+item.priority:t("Unassigned")}</strong>
              <small>{t("Source")} {t(item.severity)} {t("· Reference")} {t(item.reference_severity??"unknown")} · {t(item.verdict.replace("_"," "))}</small>
              <small>{t("Asset importance ·")} {item.criticality??t("Not recorded")}</small>
              <p>{item.explanation}</p><small>{item.policy_release} · {stamp(item.created_at)}</small>
            </article>)}
        </>:mode==="verdict"?<>
          <small>{t("Evidence ·")} {short(occurrence.id)} · {stamp(occurrence.observed_at)}</small>
          <label>{t("Technical verdict")}<select data-verdict value={verdict} disabled={busy} onChange={e=>judge(e.target.value)}>
            <option value="">{t("Choose a verdict")}</option>
            {options.map(v=><option key={v} disabled={v===row.verdict} value={v}>{t(v.replace("_"," "))}</option>)}
          </select></label></>:previous?
          <div className="frValue"><strong>{action==="undo"?t("Undo")+" "+t(previous.action):t("Separate findings")}</strong>
            <small>{short(row.id)} / {short(previous.right_finding_id)} · {previous.reason}</small></div>:
          failed?<p role="alert">{t("Cannot load match candidates.")}</p>:!value?<p>{t("Checking candidates…")}</p>:<>
            <label>{t("Same asset and service")}<select data-partner disabled={busy} value={partner} onChange={e=>select(e.target.value)}>
              <option value="">{value.items.length?t("Choose a finding"):t("No eligible findings")}</option>
              {value.items.map(item=><option key={item.id} value={item.id}>{item.title} · {short(item.id)} · v{item.version}</option>)}
            </select></label>
            {other&&<small>{t("Other verdict ·")} {t(other.verdict.replace("_"," "))} {t("· Source severity ·")} {t(other.severity)}</small>}
            <label>{t("Match decision")}<select data-match-action disabled={busy} value={action} onChange={e=>choose(e.target.value)}>
              <option value="">{t("Choose action")}</option><option value="merge">{t("Merge into this finding")}</option>
              <option value="reject">{t("Reject match")}</option></select></label>
            {action==="merge"&&<small>{t("This finding keeps its verdict. Both original records remain in history.")}</small>}
          </>}
        {analyst&&<><label>{mode==="analysis"?t("Explain this reference link"):t("Reason")}<textarea data-reason disabled={busy} maxLength={4000} rows={3} value={reason}
          onChange={e=>explain(e.target.value)} placeholder={t("Explain the supporting evidence")} /></label>
        {error&&<p role="alert">{t(error)}</p>}
        <div className="frLine"><button disabled={busy} onClick={()=>switchTo("evidence")}>{t("Cancel")}</button>
          <button className="frPrimary" disabled={busy||!ready||!reason.trim()} data-submit-review onClick={submit}>
            {busy?t("Saving…"):mode==="analysis"?t("Link reference"):t("Record decision")}</button></div></>}
      </section>}
  </>;
}
