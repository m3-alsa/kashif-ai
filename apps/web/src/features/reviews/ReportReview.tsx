import {useEffect,useRef,useState,type ReactNode} from "react";
import type {Edition,Editor,ReportDocument,ReportInput,ReportNote,ReviewInput} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {useText} from "../../locale";
import {labels,legacy} from "./documentModel";
import "./reportReview.css";

type Scope={path:string;period:string};
type ReviewProps=Scope & {version:number;layout?:ReportDocument;close:()=>void};
const actions={comment:"Section comment",resolve:"Resolution",keep_local:"Kept local edits",load_latest:"Loaded server revision"};
const states={changed:"Changed",added:"Added",removed:"Removed",moved:"Moved"};

function Frame({children,title,close,busy}:{children:ReactNode;title:string;close:()=>void;busy:boolean}){
  const t=useText(),ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className="reportReview" aria-labelledby="reviewHeading"
    onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><h2 id="reviewHeading">{title}</h2>
      <button data-close-review="" onClick={close} disabled={busy}>{t("Close")}</button>
    </header>
    {children}
  </dialog>;
}

function useDecision({path,period,version}:Scope & {version:number}){
  const [busy,wait]=useState(false),[failure,fail]=useState("");
  const key=useRef({id:"",signature:""});
  async function record(body:ReviewInput,onSuccess:(note:ReportNote)=>void){
    if(busy)return;
    wait(true);fail("");
    const signature=JSON.stringify([version,body]);
    if(key.current.signature!==signature)key.current={id:crypto.randomUUID(),signature};
    try{
      const result=await api<ReportNote>(path+"/review-notes",{method:"POST",key:key.current.id,period,version,body});
      key.current.signature="";
      onSuccess(result);
    }catch(e){
      if(e instanceof Fault)key.current.signature="";
      fail(explain(e));
    }finally{wait(false);}
  }
  return {busy,failure,record};
}

export function ReviewNotes({path,period,version,layout,close}:ReviewProps){
  const t=useText();
  const [cycle,reload]=useState(0),[body,edit]=useState(""),[reply,resolve]=useState<ReportNote>();
  const [active,choose]=useState(layout?.sections.find(s=>s.kind==="summary")?.id??layout?.sections[0].id);
  const {value,failed}=useResult(path+":"+cycle,signal=>all<ReportNote>(path+"/review-notes",period,signal));
  const {busy,failure,record}=useDecision({path,period,version});
  const form=useRef<HTMLTextAreaElement>(null);
  const closed=new Set(value?.map(row=>row.parent_id));
  function leave(){if(!body||window.confirm(t("Discard unsaved changes?")))close();}
  function post(){
    const input:ReviewInput=reply?{action:"resolve",body,parent_id:reply.id}:{action:"comment",body,section_id:active};
    void record(input,()=>{edit("");resolve(undefined);reload(n=>n+1);});
  }
  return <Frame title={t("Internal review")} close={leave} busy={busy}>
    <p>{t("Only assigned reviewers can read these notes. Client files exclude them.")}</p>
    {layout&&<div>
      {reply?<blockquote dir="auto">{reply.body}</blockquote>:
        <label>{t("Saved section")}
          <select disabled={busy} value={active} onChange={e=>choose(e.target.value)}>
            {layout.sections.map((s,i)=><option key={s.id} value={s.id}>{i+1} · {s.title||t(labels[s.kind])}</option>)}
          </select>
        </label>}
      <label>{t(reply?"Resolution":"Section comment")}
        <textarea ref={form} data-review-body="" dir="auto" rows={3} maxLength={2000} value={body}
          disabled={busy} onChange={e=>edit(e.target.value)}/>
      </label>
      <div className="reviewActions">
        <button data-review-comment={reply?undefined:""} data-review-decision={reply?"":undefined}
          disabled={busy||!body.trim()||!value} onClick={post}>{t(reply?"Record resolution":"Add comment")}</button>
        {reply&&<button disabled={busy} onClick={()=>resolve(undefined)}>{t("Cancel")}</button>}
      </div>
    </div>}
    {failure&&<p role="alert">{t(failure)}</p>}
    <h3>{t("Decision history")}</h3>
    {failed?<p role="alert">{t("Could not load review history.")}</p>:!value?<p role="status">{t("Checking…")}</p>:
      !value.length?<p>{t("No review notes yet.")}</p>:value.map(row=>{
        const section=layout?.sections.find(s=>s.id===row.section_id);
        const parent=row.parent_id&&value.find(r=>r.id===row.parent_id);
        return <article key={row.id} data-reviewed={row.action==="resolve"?"":undefined}>
          <strong>{t(actions[row.action])} {section?section.title||t(labels[section.kind]):row.section_id}</strong>
          <small><bdi>{row.author}</bdi> · {stamp(row.created_at)} · {t("Revision")} {row.report_version}</small>
          {parent&&<blockquote dir="auto">{parent.body}</blockquote>}
          {row.body&&<p dir="auto">{row.body}</p>}
          {layout&&row.action==="comment"&&!closed.has(row.id)&&<button data-review-resolve=""
            disabled={busy||!!body||!!reply} onClick={()=>{resolve(row);form.current?.focus();}}>{t("Resolve comment")}</button>}
        </article>;
      })}
  </Frame>;
}

function DraftText({draft,title,snapshot}:{draft:Editor|ReportInput;title:string;snapshot:string}){
  const t=useText(),doc=draft.document??legacy(snapshot);
  return <article>
    <h3>{title}</h3>
    <strong>{t("Executive summary")}</strong><p dir="auto">{draft.working_text}</p>
    <strong>{t("Recommendations")}</strong>
    {draft.recommendations.map(r=><p key={r.item_id} dir="auto"><bdi>{r.item_id}</bdi> · {r.body}</p>)}
    <strong>{t("Document editor")}</strong>
    {doc.sections.map(s=><details key={s.id}>
      <summary>{s.title||t(labels[s.kind])}</summary>
      {s.text&&<p dir="auto">{s.text}</p>}
      {s.image&&<img src={s.image} alt={t("Evidence image")}/>}
      <pre dir="ltr">{JSON.stringify({...s,image:undefined,text:undefined},null,2)}</pre>
    </details>)}
    {doc.style&&<details><summary>{t("Page design")}</summary><pre dir="ltr">{JSON.stringify(doc.style,null,2)}</pre></details>}
  </article>;
}

type ConflictProps=Scope & {latest:Editor;local:ReportInput;snapshot:string;close:()=>void;apply:(keep:boolean)=>void};
export function CompareDrafts({path,period,latest,local,snapshot,apply,close}:ConflictProps){
  const t=useText(),{busy,failure,record}=useDecision({path,period,version:latest.version});
  return <Frame title={t("Compare conflicting drafts")} busy={busy} close={close}>
    <p>{t("Keeping your edits pauses autosave until you save manually. Loading the server revision discards local edits.")}</p>
    <div className="reviewCompare" data-compare-drafts="">
      <DraftText title={t("Your unsaved edits")} draft={local} snapshot={snapshot}/>
      <DraftText title={t("Server revision")+" "+latest.version} draft={latest} snapshot={snapshot}/>
    </div>
    {failure&&<p role="alert">{t(failure)}</p>}
    <div className="reviewActions">
      <button data-keep-local="" disabled={busy} onClick={()=>record({action:"keep_local"},()=>apply(true))}>{t("Keep local edits")}</button>
      <button data-load-latest="" disabled={busy} onClick={()=>{
        if(window.confirm(t("Discard unsaved changes?")))void record({action:"load_latest"},()=>apply(false));
      }}>{t("Load server revision")}</button>
    </div>
  </Frame>;
}

export function EditionReview({editions,path,period,version}:Scope & {editions:Edition[];version:number}){
  const t=useText(),[show,toggle]=useState(false);
  return <>
    <button data-review-notes="" onClick={()=>toggle(true)}>{t("Internal review")}</button>
    {show&&<ReviewNotes path={path} version={version} period={period} close={()=>toggle(false)}/>}
    {editions.filter(e=>e.revision>1).map(e=>{
      const previous=editions.find(v=>v.revision===e.revision-1);
      return <details key={e.id} className="editionChanges">
        <summary data-edition-changes="">{t("Compare editions")} <bdi>r{e.revision-1} → r{e.revision}</bdi></summary>
        {[previous,e].map(row=>row&&<p key={row.id}>{t("Edition")} {row.revision} · {stamp(row.issued_at)}
          <br/><bdi>{row.template_release}</bdi><code>{row.sha256}</code></p>)}
        {!e.changes?<p>{t("Section comparison unavailable for this edition.")}</p>:
          !e.changes.length?<p>{t("No section changes.")}</p>:<ul>{e.changes.map((change,i)=>
            <li key={i} data-section-change="">{t(states[change.state])} · {change.kind==="style"?t("Page design"):
              change.position+" · "+t(labels[change.kind])}</li>)}</ul>}
      </details>;
    })}
  </>;
}
