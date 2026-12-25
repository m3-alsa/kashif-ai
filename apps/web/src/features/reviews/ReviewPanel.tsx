import {useEffect, useMemo, useRef, useState} from "react";
import {useBlocker} from "react-router";
import {ArrowLeft, CheckCircle2, CornerUpLeft, MessageSquareText} from "lucide-react";
import type {Decision, FrozenItem, Review, SnapshotView} from "../../../../../docs/api/contracts";
import {api, Fault} from "../access/api";
import {short, stamp} from "../findings/data";

type Evidence = {items:FrozenItem[]};

export function Feedback({decision,items}:Evidence & {decision:Decision}){
  const titles=new Map(items.map(item=>[item.item_id,item.title]));
  return <section data-feedback className="rvFeedback" data-accepted={decision.accepted}>
    <strong>{decision.accepted?"Accepted":"Changes requested"}</strong>
    {decision.decided_at&&<small>{stamp(decision.decided_at)}</small>}
    {decision.accepted?<code data-report-reference>{decision.report_reference}</code>:<>
      <p dir="auto">{decision.reason}</p>
      {decision.notes.map((note,i)=><article key={i}>
        <b>{titles.get(note.item_id)} · {short(note.item_id)}</b><p dir="auto">{note.body}</p>
      </article>)}
    </>}
  </section>;
}

/** Shared leave guard for the draft and unsubmitted reviewer notes. */
export function useLeaveGuard(busy:boolean,dirty:boolean){
  const blocker=useBlocker(busy||dirty);
  useEffect(()=>{
    if(blocker.state==="blocked"){
      if(!busy&&window.confirm("Discard unsaved changes?"))blocker.proceed();else blocker.reset();
    }
  },[busy,blocker]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);
}

type Props=Evidence & {
  meta:SnapshotView;period:string;reviewer:boolean;decision?:Decision;refresh:()=>void;
};

export function ReviewPanel({meta,items,period,reviewer,decision,refresh}:Props){
  const [mode,change]=useState<"items"|"return"|"accept">("items");
  const [reason,explain]=useState(""),[notes,annotate]=useState<Record<string,string>>({});
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const request=useRef({body:"",key:""});
  const version=meta.submission;
  // Resolve citations only against the submitted snapshot, even after a reassignment.
  const {receipts,attempts,operations,tasks}=useMemo(()=>({
    receipts:new Map(meta.overview.receipts.map(x=>[x.id,x])),
    attempts:new Map(meta.overview.attempts.map(x=>[x.id,x])),
    operations:new Map(meta.overview.operations.map(x=>[x.id,x])),
    tasks:new Map(meta.overview.tasks.map(x=>[x.id,x])),
  }),[meta.overview]);
  const pending=reviewer&&version.state==="submitted";
  const selected=Object.entries(notes).filter(([,body])=>body.trim());
  const unsaved=!!reason.trim()||!!selected.length;
  useLeaveGuard(busy,unsaved);
  const accepting=mode==="accept";
  const valid=accepting?meta.can_accept&&!unsaved:mode==="return"&&!!reason.trim()&&selected.length<=500;

  async function send(){
    if(!pending||busy||!valid)return;
    wait(true);fail("");
    const body:Review={snapshot_id:version.snapshot_id,accepted:accepting};
    if(!accepting){
      body.reason=reason.trim();
      body.notes=selected.map(([item_id,note])=>({item_id,body:note.trim()}));
    }
    const signature=JSON.stringify(body);
    if(signature!==request.current.body)request.current={body:signature,key:crypto.randomUUID()};
    try{
      await api<Decision>("submissions/"+version.id+"/decision",{
        method:"POST",period,version:version.number,key:request.current.key,body
      });
      refresh();
    }catch(error){
      if(error instanceof Fault){
        request.current={body:"",key:""};
        fail("Decision blocked. Check the version, access and evidence. Copy your notes before refreshing.");
      }else fail("Confirmation unavailable. Retry unchanged to check the same decision.");
    }finally{wait(false);}
  }

  return <article className="rvCard">
    <h2>{mode==="items"?<>Frozen findings · {items.length}</>:accepting?
      <><CheckCircle2/>Accept version {version.number}</>:<><MessageSquareText/>Request changes</>}</h2>
    <div key={mode} className="rvScroll rvEdit">
      {mode==="items"?<>
        {decision&&<Feedback decision={decision} items={items}/>}
        {items.map(item=><details key={item.item_id} data-frozen-item={item.item_id}>
          <summary>{item.title} · {item.evidence.length} citations
            <small className="rvOccurrence">Occurrence {short(item.occurrence_id)}</small>
          </summary>
          <small>Item {short(item.item_id)}</small>
          {item.values.map(v=><p key={v.key}><b>{v.key}</b> · {v.value}</p>)}
          {item.evidence.map((s,i)=>{
            const receipt=receipts.get(s.receipt_id);
            const attempt=s.attempt_id?attempts.get(s.attempt_id):undefined;
            const operation=attempt&&operations.get(attempt.operation_id);
            const task=operation&&tasks.get(operation.task_id);
            const linked=task&&operation&&attempt&&attempt.number===s.attempt_number;
            return <article key={i} data-citation={s.observation_id}>
              <strong>{s.field} · {s.locator}</strong>
              <p>{receipt?<>EV-{String(receipt.number).padStart(3,"0")} · <bdi>{receipt.original_name}</bdi></>:"Receipt link unavailable"}</p>
              <small>{linked
                ?<>Task #{task.number} · Operation {operation.position} · Attempt {attempt.number}</>
                :s.attempt_id==null&&s.attempt_number==null?"No linked attempt":"Attempt link unavailable"}</small>
              <details><summary>Source details</summary>
                <dl>{Object.entries({"SHA-256":receipt?.sha256,Receipt:s.receipt_id,Reading:s.reading_id,
                  Observation:s.observation_id,Batch:s.batch_id,Input:s.input_id,Job:s.job_id,
                  Attempt:linked?attempt.id:null}).map(([label,value])=>value&&
                  <div key={label}><dt>{label}</dt><dd><code>{value}</code></dd></div>)}</dl>
              </details>
            </article>;
          })}
        </details>)}
        {pending&&unsaved&&<p>Finish the return or clear your notes before accepting.</p>}
      </>:accepting?<section className="rvConfirm">
        <CheckCircle2/><h3>Confirm this submission</h3>
        <p>Acceptance locks version {version.number} and creates one report reference. This decision is final.</p>
        <code>{version.sha256}</code>
      </section>:<>
        <label>Reason for return<textarea data-reason required maxLength={4000} dir="auto" rows={3}
          value={reason} disabled={busy} onChange={e=>explain(e.target.value)}/></label>
        <h3>Item notes · {selected.length} / 500</h3>
        {items.map(item=><label key={item.item_id}>{item.title} · {short(item.item_id)}
          <textarea data-item-note rows={2} dir="auto" maxLength={4000} placeholder="Optional correction for this item"
            disabled={busy||selected.length>=500&&!notes[item.item_id]} value={notes[item.item_id]??""}
            onChange={e=>annotate({...notes,[item.item_id]:e.target.value})}/></label>)}
      </>}
    </div>
    {error&&<div role="alert">{error}</div>}
    {pending&&<div className="rvActions">{mode==="items"?<>
      <button data-return onClick={()=>change("return")}><CornerUpLeft/>Return for changes</button>
      {!meta.can_accept?<button onClick={refresh} disabled={unsaved}>Recheck evidence</button>:
        <button data-accept className="rvPrimary" disabled={unsaved} onClick={()=>change("accept")}><CheckCircle2/>Accept version</button>}
    </>:<>
      <button disabled={busy} onClick={()=>change("items")}><ArrowLeft/>Findings</button>
      <button data-decide className="rvPrimary" onClick={send} disabled={busy||!valid}>
        {busy?"Saving…":accepting?"Confirm acceptance":"Send back to analyst"}</button>
    </>}</div>}
  </article>;
}
