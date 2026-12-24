import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {BookOpen,CheckCircle2,Download,Eye,FileText,Save} from "lucide-react";
import type {Accepted,Edition,Editor,Engagement,FrozenItem,Job,Report,ReportInput,ReportPreview,SnapshotView,Submission} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {short,stamp,useResult} from "../findings/data";
import {Corrections} from "./Corrections";
import {Handover} from "./Handover";
import {Assistance} from "./Assistance";
import {useLeaveGuard} from "./ReviewPanel";
import "./submissions.css";
import "./reports.css";

type Scope={id:string;period:string;role:string};
type Work={editor:Editor;items:FrozenItem[];meta:SnapshotView};

export function Reports({role}:{role:string}){
  const [query]=useSearchParams();
  const id=query.get("case")!,period=query.get("period")!;
  const [revoked,mask]=useState(false);
  useEffect(()=>{
    const hide=()=>mask(true);
    window.addEventListener("live-revoked",hide);
    return ()=>window.removeEventListener("live-revoked",hide);
  },[]);
  if(revoked)return <p role="alert">Access changed. Refresh to verify your assignment.</p>;
  return <Desk key={id+period+role} id={id} period={period} role={role}/>;
}

function Desk({id,period,role}:Scope){
  const [cycle,reload]=useState(0);
  const [params]=useSearchParams();
  const path="engagements/"+id;
  const correcting=role==="reviewer"&&params.get("stage")==="correction";
  const {value,failed}=useResult(cycle+":"+correcting,async signal=>{
    const engagement=await api<Engagement>(path,{period});
    if(engagement.period_id!==period||engagement.id!==id)throw Error();
    const [row]=await all<Report>(path+"/reports",period,signal);
    let work:Work|undefined,edition:Edition|undefined,list:Edition[]=[];
    if(row?.current_id&&role!=="analyst"){
      list=await all<Edition>("reports/"+row.id+"/versions",period,signal);
      edition=list.find(v=>v.id===row.current_id&&!v.replaced_at);
      if(!edition)throw Error();
    }
    if(row&&role==="reviewer"&&(!row.current_id||(correcting&&row.correction_id))){
      const versions=await all<Submission>(path+"/submissions",period,signal);
      const approved=versions.find(v=>v.snapshot_id===row.snapshot_id&&v.state==="accepted");
      if(!approved)throw Error();
      const route="submissions/"+approved.id;
      const [editor,items,meta]=await Promise.all([
        api<Editor>("reports/"+row.id+"/editor",{period}),all<FrozenItem>(route+"/items",period,signal),
        api<SnapshotView>(route,{period})
      ]);
      if(editor.correction_id!==row.correction_id)throw Error();
      work={editor,items,meta};
    }
    return {engagement,row,work,edition,list};
  });
  if(failed)return <p role="alert">Report unavailable. <Link to="/engagements">Check your assignment</Link></p>;
  if(!value)return <p role="status">Checking report access…</p>;
  const {engagement,row,work,edition}=value;
  const back="/submissions?"+new URLSearchParams({case:id,period});
  const reportUrl="/reports?"+new URLSearchParams({case:id,period});
  const canDeliver=role==="manager"&&row&&edition;
  const delivering=canDeliver&&params.has("stage");
  return <section className="rvDesk">
    <div className="rvBar"><FileText/><h1>Reports</h1><span>{engagement.client_name} / {engagement.reference} · {row?.reference??engagement.name}</span>
      {correcting&&work&&<Link to={reportUrl}>Current Word report</Link>}
      {canDeliver&&<Link data-handover className="hvButton" to={delivering?reportUrl:reportUrl+"&stage=receipt"}>{delivering?"Word report":"Delivery & closure"}</Link>}
      {engagement.status!=="closed"&&<Link to={back}>Submissions</Link>}</div>
    {delivering&&row&&edition?<Handover job={engagement} report={row} edition={edition} refresh={()=>reload(n=>n+1)}/>:
      row&&work?<Writer {...work} row={row} period={period} refresh={()=>reload(n=>n+1)}/>:
      <div className={edition?"rvGrid":"rvSingle"}><article className="rvCard" data-report-status>
        <h2><BookOpen/>{row?.current_id?"Word report issued":row?"In editorial review":"No accepted submission"}</h2>
        <div className="rvScroll">
          {!row?<p>The report becomes available when a reviewer accepts a submission.</p>:<>
            <p>{row.reference}</p>
            {edition?<FileLink row={row} edition={edition} period={period}/>:<p>{row.current_id?
              "The current edition is available to the reviewer and manager.":"The assigned reviewer is preparing the report."}</p>}
          </>}
        </div>
        <div className="rvActions"><button onClick={()=>reload(n=>n+1)}>Refresh status</button></div>
      </article>
      {edition&&row&&<Corrections row={row} editions={value.list} url={reportUrl} manager={role==="manager"} period={period} refresh={()=>reload(n=>n+1)}/>}
      </div>}
  </section>;
}

function FileLink({row,edition,period}:{row:Report;edition:Edition;period:string}){
  const [busy,setBusy]=useState(false),[failed,fail]=useState(false);
  async function download(){
    setBusy(true);fail(false);
    try{
      const response=await fetch("/api/v1/reports/"+row.id+"/file?version_id="+edition.id,{
        credentials:"same-origin",cache:"no-store",headers:{"X-Period-ID":period},signal:AbortSignal.timeout(30000)
      });
      if(!response.ok)throw Error();
      const blob=await response.blob();
      const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
      if(Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("")!==edition.sha256)throw Error();
      const link=document.createElement("a");
      link.download=row.reference+"-r"+edition.revision+".docx";
      link.href=URL.createObjectURL(blob);
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{fail(true);}finally{setBusy(false);}
  }
  return <div className="rvConfirm">
    <h3>Edition {edition.revision} · {stamp(edition.issued_at)}</h3>
    <code>SHA-256 · {edition.sha256}</code>
    <button data-download-report disabled={busy} onClick={download}><Download/>{busy?"Verifying…":"Download Word"}</button>
    {failed&&<p role="alert">Download blocked. Refresh the edition and check access or integrity.</p>}
  </div>;
}

function Writer({editor,items,meta,row,period,refresh}:Work & {row:Report;period:string;refresh:()=>void}){
  const {summary,overview}=meta;
  const path="reports/"+row.id;
  const [assisting,assist]=useState(false);
  const [text,write]=useState(editor.working_text??"");
  const [notes,annotate]=useState<Record<string,string>>(()=>Object.fromEntries(editor.recommendations.map(r=>[r.item_id,r.body])));
  const [saved,commit]=useState(editor);
  const [index,choose]=useState(0),[error,fail]=useState("");
  const [preview,show]=useState<ReportPreview>(),[busy,wait]=useState(false);
  const [job,track]=useState<string>();
  const key=useRef({signature:"",id:""});
  const item=items[index];
  const recommendations=items.filter(i=>notes[i.item_id]?.trim()).map(i=>({
    item_id:i.item_id,body:notes[i.item_id].trim(),provenance:"manual" as const
  }));
  const changed=text!==(saved.working_text??"")||recommendations.length!==saved.recommendations.length||
    saved.recommendations.some(r=>notes[r.item_id]?.trim()!==r.body);
  const blocked=busy||!!job;
  const [pending,guard]=useState(false);
  useLeaveGuard(busy,changed||pending);
  const action=useRef(false);
  async function perform(kind:"save"|"preview"|"issue"){
    if(action.current||job)return;
    action.current=true;wait(true);fail("");
    try{
      if(kind==="preview"){
        const result=await api<ReportPreview>(path+"/preview",{period});
        if(result.version!==saved.version)throw Error("stale");
        show(result);return;
      }
      const data:ReportInput={working_text:text.trim(),recommendations,...(saved.correction_id?{correction_id:saved.correction_id}:{})};
      const body=kind==="save"?data:{preview_digest:preview!.preview_digest,template_release:preview!.template_release};
      const signature=JSON.stringify([saved.version,kind,body]);
      if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
      const options={body,period,key:key.current.id,version:saved.version};
      if(kind==="save"){
        const result=await api<Editor>(path+"/editor",{...options,method:"PUT"});
        commit(result);write(result.working_text??"");show(undefined);
      }else{
        const result=saved.correction_id?
          await api<Accepted>("corrections/"+saved.correction_id+"/apply",{...options,method:"POST",version:saved.correction_version,
            body:{...body,previous_id:row.current_id,report_version:saved.version}}):
          await api<Accepted>(path+"/issue",{...options,method:"POST"});
        track(result.job_id);
      }
    }catch(e){
      if(e instanceof Fault||e instanceof Error&&e.message==="stale"){
        fail("Revision or permission changed, or the report is locked. Copy any edits before refreshing.");
        key.current={signature:"",id:""};show(undefined);
      }else fail("No confirmation. Retry the same request without changes.");
    }finally{action.current=false;wait(false);}
  }

  useEffect(()=>{
    if(!changed||blocked||error||preview||!text.trim())return;
    const timer=window.setTimeout(()=>void perform("save"),4500);
    return ()=>window.clearTimeout(timer);
  },[text,notes,changed,blocked,error,preview]);

  useEffect(()=>{
    if(!job)return;
    let stopped=false,timer=0;
    async function update(){
      try{
        const status=await api<Job>("jobs/"+job,{period});
        if(stopped)return;
        if(status.state==="done"){refresh();return;}
        if(["failed","cancelled","reconcile"].includes(status.state)){
          track(undefined);show(undefined);key.current={signature:"",id:""};
          fail("Word file not issued. Check the evidence and preview again.");return;
        }
        timer=window.setTimeout(update,1200);
      }catch{
        if(!stopped)fail("Publication status unavailable. Reopen Reports to check before retrying.");
      }
    }
    void update();
    return ()=>{stopped=true;window.clearTimeout(timer);};
  },[job,period]);

  return <>
    {error&&<p role="alert">{error}</p>}
    <div className="rvGrid rvWriter">
      <article className="rvCard">
        <h2>{saved.correction_id?"Replacement draft":"Report editor"} <small>{busy?"Checking…":changed?"Unsaved":"Revision "+saved.version}</small></h2>
        <div className="rvScroll rvEdit">
          <label>Executive summary
            <textarea data-report-text rows={7} maxLength={50000} disabled={blocked||!!preview||assisting} value={text}
              onChange={e=>write(e.target.value)} placeholder="Summarize the impact, coverage and limitations in English."/>
          </label>
          <details><summary>Accepted analyst summary</summary><p dir="auto">{summary}</p>
            <button disabled={blocked||!!preview||assisting||!!text} onClick={()=>write(summary)}>Use as starting text</button></details>
          <small>{text.length} / 50,000 characters · Autosaves after 4.5 seconds</small>
        </div>
        <div className="rvActions">{preview?
          <button disabled={blocked} onClick={()=>show(undefined)}>Return to editor</button>:<>
          <button data-save-report disabled={blocked||!changed||!text.trim()} onClick={()=>perform("save")}><Save/>Save now</button>
          <button data-preview-report className="rvPrimary" disabled={blocked||assisting||changed||!text.trim()} onClick={()=>perform("preview")}><Eye/>Preview report</button>
        </>}</div>
      </article>
      {preview?<article className="rvCard">
        <h2>Publication preview <small>{preview.template_release}</small></h2>
        <div className="rvScroll">
          {preview.issues.map(issue=><p key={issue.path} role="alert">{issue.message}</p>)}
          <p>{row.reference} · {items.length} items · {recommendations.length} recommendations</p>
          {preview.sections.map((section,i)=><details key={section} open={i===0}>
            <summary>{section}</summary>
            {i===0?<p>{text}</p>:section==="Recommendations"?recommendations.map(r=>
              <p key={r.item_id}>{items.find(v=>v.item_id===r.item_id)?.title} · {r.body}</p>):
              section==="Findings"?items.map(it=><p key={it.item_id}>{it.title}</p>):
              section==="Scope and Coverage"?<>
                <p>Included · {overview.scope.limits.join(" · ")}</p>
                <p>Excluded · {overview.scope.exclusions.join(" · ")||"None"}</p>
                {meta.gaps.map((g,i)=><p key={i}>{g}</p>)}
                {overview.operations.filter(op=>op.reason).map(op=><p key={op.id}>{op.source} · {op.reason}</p>)}
                {preview.partial?.map((note,i)=><p key={i}>Partial · {note}</p>)}
              </>:section==="Assets and Services"?<>
                <p>Assets {overview.assets} · Services {overview.services} · Relationships {overview.relations}</p>
                {preview.inventory?.map((asset,i)=><p key={i}>{asset.name} · {asset.services.join(", ")||"Not established"}</p>)}
                {preview.links?.map((edge,i)=><p key={i}>{edge.source} · {edge.kind} · {edge.target}</p>)}
              </>:section==="Evidence Index"?overview.receipts.map(file=>
                <p key={file.id}>EV-{String(file.number).padStart(3,"0")} · {file.original_name}<code>{file.sha256}</code></p>):
                <p>From the accepted submission · {short(row.snapshot_id)}</p>}
          </details>)}
          <code>{preview.preview_digest}</code>
        </div>
        <div className="rvActions">{job?<strong role="status">Preparing and verifying Word…</strong>:<>
          <small>{saved.correction_id?"Replaces the current Word file after verification.":"Issuing locks this revision."}</small>
          <button data-issue-report className="rvPrimary" disabled={blocked||!!preview.issues.length}
            onClick={()=>perform("issue")}><CheckCircle2/>{saved.correction_id?"Issue replacement":"Issue Word report"}</button>
        </>}</div>
      </article>:assisting?<Assistance report={row} period={period} editor={saved} items={items}
        initial={index} guard={guard} back={()=>{assist(false);guard(false);}} update={next=>{
          commit(next);write(next.working_text??"");
          annotate(Object.fromEntries(next.recommendations.map(r=>[r.item_id,r.body])));
        }}/>:<article className="rvCard">
        <h2>Recommendations <small>{recommendations.length} written · {items.length} items</small></h2>
        <div className="rvScroll rvEdit">
          <label>Accepted finding
            <select aria-label="Accepted finding" value={index} onChange={e=>choose(Number(e.target.value))}>
              {items.map((r,i)=><option key={r.item_id} value={i}>{notes[r.item_id]?.trim()?"✓ ":""}F-{String(i+1).padStart(3,"0")} · {r.title}</option>)}
            </select>
          </label>
          {item&&<>
            <p>{item.values.filter(v=>["severity","verdict","priority"].includes(v.key)).map(v=>v.value).join(" · ")} · {item.evidence.length} {item.evidence.length===1?"citation":"citations"}</p>
            <label>{saved.recommendations.some(r=>r.item_id===item.item_id&&r.provenance==="assisted"&&r.body===notes[item.item_id])
              ?"Reviewed suggestion":"Manual recommendation"}
              <textarea data-action value={notes[item.item_id]??""} rows={5} maxLength={4000} disabled={blocked}
                onChange={e=>annotate({...notes,[item.item_id]:e.target.value})} placeholder="Describe the recommended action and verification."/>
            </label>
            <details><summary>Source locations</summary>{item.evidence.map((e,i)=><p key={i}>{e.field} · {e.locator}</p>)}</details>
          </>}
        </div>
        <div className="rvActions">
          <button disabled={index===0} onClick={()=>choose(index-1)}>Previous</button>
          <span>{index+1} of {items.length}</span>
          <button data-assist hidden={!!saved.correction_id} disabled={blocked||changed||!!saved.correction_id} onClick={()=>assist(true)}>Local assistant</button>
          <button disabled={index>=items.length-1} onClick={()=>choose(index+1)}>Next item</button>
        </div>
      </article>}
    </div>
  </>;
}
