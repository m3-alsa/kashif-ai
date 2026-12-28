import {SectionTitle} from "../SectionTitle";
import {valueLabel} from "./findingLabels";
import {useText} from "../../locale";
import {useEffect,useMemo,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {BookOpen,CheckCircle2,Download,Eye,FileText,Save} from "lucide-react";
import type {Accepted,Edition,Editor,Engagement,FrozenItem,Job,Report,ReportInput,ReportPreview,SnapshotView,Submission} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {short,stamp,useResult} from "../findings/data";
import {Corrections} from "./Corrections";
import {Handover} from "./Handover";
import {PdfFile} from "./PdfFile";
import {Assistance} from "./Assistance";
import {FrozenSources,useFrozenSources,verifySubmission} from "./FrozenSources";
import {useLeaveGuard} from "./ReviewPanel";
import "./submissions.css";
import {Studio,type TemplateFile} from "./Studio";
import {DocumentStudio} from "./DocumentStudio";
import {CompareDrafts,EditionReview,ReviewNotes} from "./ReportReview";
import {DocumentPaper} from "./DocumentPaper";
import {legacy,rebaseSummary,bytes} from "./documentModel";
import "./reports.css";

type Scope={id:string;period:string;role:string};
type Work={editor:Editor;items:FrozenItem[];meta:SnapshotView};

export function Reports({role}:{role:string}){
  const t=useText();
  const [query]=useSearchParams();
  const id=query.get("case")!,period=query.get("period")!;
  const [revoked,mask]=useState(false);
  useEffect(()=>{
    const hide=()=>mask(true);
    window.addEventListener("live-revoked",hide);
    return ()=>window.removeEventListener("live-revoked",hide);
  },[]);
  if(revoked)return <p role="alert">{t("Access changed. Refresh to verify your assignment.")}</p>;
  return <Desk key={id+period+role} id={id} period={period} role={role}/>;
}

function Desk({id,period,role}:Scope){
  const t=useText();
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
      verifySubmission(approved,meta.submission);
      if(editor.correction_id!==row.correction_id)throw Error();
      work={editor,items,meta};
    }
    return {engagement,row,work,edition,list};
  });
  if(failed)return <p role="alert" data-report-unavailable="">{t("Report unavailable.")} <Link to="/engagements">{t("Check your assignment")}</Link></p>;
  if(!value)return <p role="status">{t("Checking report access…")}</p>;
  const {engagement,row,work,edition}=value;
  const back="/submissions?"+new URLSearchParams({case:id,period});
  const reportUrl="/reports?"+new URLSearchParams({case:id,period});
  const canDeliver=role==="manager"&&row&&edition;
  const delivering=canDeliver&&params.has("stage");
  return <section className="rvDesk">
    <div className="rvBar"><SectionTitle area="reports">{t("Reports")}</SectionTitle><span>{engagement.client_name} / {engagement.reference} · {row?.reference??engagement.name}</span>
      {correcting&&work&&<Link to={reportUrl}>{t("Current Word report")}</Link>}
      {canDeliver&&<Link data-handover className="hvButton" to={delivering?reportUrl:reportUrl+"&stage=receipt"}>{delivering?t("Word report"):t("Delivery & closure")}</Link>}
      {engagement.status!=="closed"&&<Link to={back}>{t("Submissions")}</Link>}</div>
    {delivering&&row&&edition?<Handover job={engagement} report={row} edition={edition} refresh={()=>reload(n=>n+1)}/>:
      row&&work?<Writer key={row.id+":"+period+":"+row.correction_id} {...work} row={row} period={period} refresh={()=>reload(n=>n+1)}/>:
      <div className={edition?"rvGrid":"rvSingle"}><article className="rvCard" data-report-status>
        <h2><BookOpen/>{row?.current_id?t("Word report issued"):row?t("In editorial review"):t("No accepted submission")}</h2>
        <div className="rvScroll">
          {!row?<p>{t("The report becomes available when a reviewer accepts a submission.")}</p>:<>
            <p>{row.reference}</p>
            {edition?<FileLink row={row} edition={edition} period={period}/>:<p>{row.current_id?
              t("The current edition is available to the reviewer and manager."):t("The assigned reviewer is preparing the report.")}</p>}
            {edition&&role==="reviewer"&&<EditionReview editions={value.list} path={"reports/"+row.id} period={period} version={row.version}/>}
          </>}
        </div>
        <div className="rvActions"><button onClick={()=>reload(n=>n+1)}>{t("Refresh status")}</button></div>
      </article>
      {edition&&row&&<Corrections row={row} editions={value.list} url={reportUrl} manager={role==="manager"} period={period} refresh={()=>reload(n=>n+1)}/>}
      </div>}
  </section>;
}

function FileLink({row,edition,period}:{row:Report;edition:Edition;period:string}){
  const t=useText();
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
    <h3>{t("Edition")} {edition.revision} · {stamp(edition.issued_at)}</h3>
    <code>SHA-256 · {edition.sha256}</code>
    <button data-download-report disabled={busy} onClick={download}><Download/>{busy?t("Verifying…"):t("Download Word")}</button>
    {failed&&<p role="alert">{t("Download blocked. Refresh the edition and check access or integrity.")}</p>}
    <PdfFile key={edition.id+edition.sha256} row={row} edition={edition} period={period}/>
  </div>;
}

const findingCode=(index:number)=>"F-"+String(index+1).padStart(3,"0");

/** Match Word numbering by frozen ordinal. Multiple fields can cite one location. */
function EvidenceIndex({items,overview}:{items:FrozenItem[];overview:SnapshotView["overview"]}){
  const locations=useMemo(()=>{
    const groups=new Map<string,Set<string>>();
    items.forEach((item,index)=>{
      for(const source of item.evidence){
        const entries=groups.get(source.receipt_id)??new Set<string>();
        entries.add(findingCode(index)+" · "+source.locator);
        groups.set(source.receipt_id,entries);
      }
    });
    return groups;
  },[items]);
  return <>{overview.receipts.map(file=>
    <article key={file.id} className="reportReceipt">
      <details open>
        <summary><bdi>EV-{String(file.number).padStart(3,"0")}</bdi> · <bdi>{file.original_name}</bdi></summary>
        <code dir="ltr">{file.sha256}</code>
        <ul>{Array.from(locations.get(file.id)??[]).sort().map(loc=><li key={loc}><bdi>{loc}</bdi></li>)}</ul>
      </details>
    </article>)}</>;
}

// Editorial hints only. Never change accepted evidence or the server's publication rules.
function incompleteLine(value:string){
  const lines=value.split("\n");
  let start=0;
  for(const [i,line] of lines.entries()){
    const label=line.trim();
    const next=lines[i+1]?.trim();
    const empty=/[:：]$/.test(label)&&(!next||/[:：]$/.test(next));
    if(empty||/\{\{[^{}\n]{1,80}\}\}|\[___\]/.test(label))
      return {start,end:start+line.length};
    start+=line.length+1;
  }
}

function Writer({editor,items,meta,row,period,refresh}:Work & {row:Report;period:string;refresh:()=>void}){
  const t=useText();
  const {summary,overview}=meta;
  const sources=useFrozenSources(meta);
  const path="reports/"+row.id;
  const [assisting,assist]=useState(false);
  const [text,setText]=useState(editor.working_text??"");
  const [layout,setLayout]=useState(editor.document);
  const [design,openDesign]=useState(false);
  function write(value:string){
    setLayout(rebaseSummary(layout,text,value));
    setText(value);
  }
  const [notes,annotate]=useState<Record<string,string>>(()=>Object.fromEntries(editor.recommendations.map(r=>[r.item_id,r.body])));
  const [saved,commit]=useState(editor);
  const [index,choose]=useState(0),[error,fail]=useState("");
  const [preview,show]=useState<ReportPreview>(),[busy,wait]=useState(false);
  const [job,track]=useState<string>();
  const key=useRef({signature:"",id:""});
  const item=items[index];
  // Keep the frozen item order and wrap once without changing draft contents.
  const missing=items.findIndex((_,offset)=>{
    const next=(index+1+offset)%items.length;
    return next!==index&&!notes[items[next].item_id]?.trim();
  });
  const recommendations=items.filter(i=>notes[i.item_id]?.trim()).map(i=>({
    item_id:i.item_id,body:notes[i.item_id].trim(),provenance:"manual" as const
  }));
  const changed=text!==(saved.working_text??"")||JSON.stringify(layout)!==JSON.stringify(saved.document)||recommendations.length!==saved.recommendations.length||
    saved.recommendations.some(r=>notes[r.item_id]?.trim()!==r.body);
  const blocked=busy||!!job;
  const [pending,guard]=useState(false);
  const [proof,showProof]=useState(false);
  const [libraries,setLibraries]=useState<{summary:TemplateFile[];action:TemplateFile[]}>({summary:[],action:[]});
  const [studio,openStudio]=useState<"summary"|"action">();
  const [review,showReview]=useState(false),[conflict,compare]=useState<Editor>();
  const [manual,requireSave]=useState(false);
  useLeaveGuard(busy,changed||pending||!!studio||design||review||!!conflict);
  const input:ReportInput={working_text:text.trim(),recommendations,...(saved.correction_id?{correction_id:saved.correction_id}:{}),
    ...(layout?{document:rebaseSummary(layout,text,text.trim())}:{})};
  const source={meta,items,notes,reference:row.reference,editor};
  const action=useRef(false);
  const summaryBox=useRef<HTMLTextAreaElement>(null),actionBox=useRef<HTMLTextAreaElement>(null);
  const checks=useMemo(()=>{
    if(!preview)return [];
    const fields=[{id:"summary",position:-1,value:text},...items.map((entry,position)=>({
      id:entry.item_id,position,value:notes[entry.item_id]??""
    }))];
    return fields.flatMap(({id,position,value})=>{
      const line=incompleteLine(value);
      return line?[{id,position,...line}]:[];
    });
  },[preview,items,text,notes]);
  function inspect(check:typeof checks[number]){
    const box=check.position<0?summaryBox:actionBox;
    if(check.position>=0)choose(check.position);
    show(undefined);
    requestAnimationFrame(()=>{
      box.current?.focus();
      box.current?.setSelectionRange(check.start,check.end);
    });
  }
  async function perform(kind:"save"|"preview"|"issue"){
    if(action.current||job)return;
    action.current=true;wait(true);fail("");
    try{
      if(kind==="preview"){
        const result=await api<ReportPreview>(path+"/preview",{period,language:document.documentElement.lang==="ar"?"ar":"en"});
        if(result.version!==saved.version)throw Error("stale");
        show(result);return;
      }
      if(kind==="save"&&bytes(input)>65536){fail("Draft exceeds the 64 KiB save limit.");return;}
      const body=kind==="save"?input:{preview_digest:preview!.preview_digest,template_release:preview!.template_release};
      const signature=JSON.stringify([saved.version,kind,body]);
      if(key.current.signature!==signature)key.current={signature,id:crypto.randomUUID()};
      const options={body,period,key:key.current.id,version:saved.version};
      if(kind==="save"){
        const result=await api<Editor>(path+"/editor",{...options,method:"PUT"});
        commit(result);setText(result.working_text??"");setLayout(result.document);show(undefined);requireSave(false);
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
        if(kind==="save"&&e instanceof Fault&&e.problem.code==="version_conflict"){
          requireSave(true);
          try{
            const latest=await api<Editor>(path+"/editor",{period});
            if(latest.version>saved.version&&latest.correction_id===saved.correction_id&&
              (!latest.document||latest.document.snapshot_id===row.snapshot_id))compare(latest);
          }catch{/* Keep the local draft and the access warning. */}
        }
      }else fail("No confirmation. Retry the same request without changes.");
    }finally{action.current=false;wait(false);}
  }

  useEffect(()=>{
    if(studio||design||review||manual||conflict||!changed||blocked||error||preview||!text.trim())return;
    const timer=window.setTimeout(()=>void perform("save"),4500);
    return ()=>window.clearTimeout(timer);
  },[text,notes,layout,changed,blocked,error,preview,studio,design,review,manual,conflict]);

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
    {error&&<p role="alert">{t(error)}</p>}
    {manual&&changed&&!error&&<p role="status">{t("Autosave paused. Review your changes and save manually.")}</p>}
    {review&&<ReviewNotes path={path} period={period} version={saved.version}
      layout={saved.document??legacy(row.snapshot_id)} close={()=>showReview(false)}/>}
    {conflict&&<CompareDrafts path={path} period={period} snapshot={row.snapshot_id} latest={conflict}
      local={{...input,working_text:text,document:layout}} close={()=>compare(undefined)} apply={keep=>{
        if(!keep){
          setText(conflict.working_text??"");setLayout(conflict.document);
          annotate(Object.fromEntries(conflict.recommendations.map(r=>[r.item_id,r.body])));
        }
        commit(conflict);compare(undefined);requireSave(keep);fail("");
      }}/>}
    {design&&<DocumentStudio source={source} path={path} period={period} input={input} initial={{summary:text,document:layout??legacy(row.snapshot_id)}}
      close={()=>openDesign(false)} apply={draft=>{setText(draft.summary);setLayout(draft.document);openDesign(false);fail("");}}/>}
    {studio&&<Studio library={libraries[studio]} update={files=>setLibraries(prev=>({...prev,[studio]:files}))}
      initial={studio==="summary"?text:notes[item.item_id]??""} count={overview.findings} occurrences={overview.occurrences}
      summary={summary} finding={studio==="action"?item.title:undefined} close={()=>openStudio(undefined)}
      apply={value=>{
        if(studio==="summary")write(value);else annotate({...notes,[item.item_id]:value});
        openStudio(undefined);
      }}/>}
    <div className="rvGrid rvWriter" data-proof={proof&&!preview&&!assisting}>
      <article className="rvCard">
        <h2>{saved.correction_id?t("Replacement draft"):t("Report editor")} <small>{busy?t("Checking…"):changed?t("Unsaved"):t("Revision")+" "+saved.version}</small></h2>
        <div className="rvScroll rvEdit">
          {!preview&&!assisting&&<button data-open-document="" disabled={blocked} onClick={()=>openDesign(true)}><FileText/>{t("Document editor")}</button>}
          {!preview&&!assisting&&<button data-review-notes="" disabled={blocked} onClick={()=>showReview(true)}>{t("Internal review")}</button>}
          {!preview&&!assisting&&<button data-live-proof aria-pressed={proof} onClick={()=>showProof(!proof)}>
            <Eye/>{proof?t("Recommendations"):t("Live draft")}</button>}
          {!preview&&!assisting&&<button data-open-studio="summary" disabled={blocked} onClick={()=>openStudio("summary")}><FileText/>{t("Templates and expanded editor")}</button>}
          <label>{t("Executive summary")}
            <textarea ref={summaryBox} data-report-text rows={7} maxLength={50000} disabled={blocked||!!preview||assisting} value={text}
              onChange={e=>write(e.target.value)} placeholder={t("Summarize the impact, coverage and limitations in English.")}/>
          </label>
          <details><summary>{t("Accepted analyst summary")}</summary><p dir="auto">{summary}</p>
            <button disabled={blocked||!!preview||assisting||!!text} onClick={()=>write(summary)}>{t("Use as starting text")}</button></details>
          <small>{text.length} {t("/ 50,000 characters · Autosaves after 4.5 seconds")}</small>
        </div>
        <div className="rvActions">{preview?
          <button disabled={blocked} onClick={()=>show(undefined)}>{t("Return to editor")}</button>:<>
          <button data-save-report disabled={blocked||!changed||!text.trim()} onClick={()=>perform("save")}><Save/>{t("Save now")}</button>
          <button data-preview-report className="rvPrimary" disabled={blocked||assisting||changed||!text.trim()} onClick={()=>{showProof(false);perform("preview");}}><Eye/>{t("Preview report")}</button>
        </>}</div>
      </article>
      {preview?<article className="rvCard reportPaper">
        <h2>{t("Publication preview")} <small data-report-language title={preview.template_release}>
            {preview.template_release==="assessment-ar-1"?t("Word · Arabic"):t("Word · English")}
          </small></h2>
        <div className="rvScroll">
          {checks.length>0&&<section className="reportChecks">
            <strong>{t("Check for unfinished text")} · {checks.length}</strong>
            <div>{checks.map(check=><button key={check.id} disabled={blocked} data-report-check={check.id}
              onClick={()=>inspect(check)}>{check.position<0?t("Executive summary"):findingCode(check.position)}</button>)}</div>
          </section>}
          {preview.issues.map(issue=><p key={issue.path} role="alert">{issue.code==="report_budget"?
            t("Reduce the selected findings or the amount of evidence cited in this report."):t(issue.message)}</p>)}
          <p>{row.reference} · {items.length} {t("items ·")} {recommendations.length} {t("recommendations")}</p>
          {preview.sections.map((section,i)=><details key={section} data-report-index={section==="Evidence Index"?"":undefined} open={i===0}>
            <summary>{t(section)}</summary>
            {i===0?<p>{text}</p>:section==="Recommendations"?recommendations.map(r=>
              <p key={r.item_id}>{items.find(v=>v.item_id===r.item_id)?.title} · {r.body}</p>):
              section==="Findings"?items.map((it,i)=><p key={it.item_id}><bdi>{findingCode(i)}</bdi> · <bdi>{it.title}</bdi></p>):
              section==="Scope and Coverage"?<>
                <p>{t("Included ·")} {overview.scope.limits.join(" · ")}</p>
                <p>{t("Excluded ·")} {overview.scope.exclusions.join(" · ")||t("None")}</p>
                {meta.gaps.map((g,i)=><p key={i}>{g}</p>)}
                {overview.operations.filter(op=>op.reason).map(op=><p key={op.id}>{op.source} · {op.reason}</p>)}
                {preview.partial?.map((note,i)=><p key={i}>{t("Partial ·")} {note}</p>)}
              </>:section==="Assets and Services"?<>
                <p>{t("Assets")} {overview.assets} {t("· Services")} {overview.services} {t("· Relationships")} {overview.relations}</p>
                {preview.inventory?.map((asset,i)=><p key={i}>{asset.name} · {asset.services.join(", ")||t("Not established")}</p>)}
                {preview.links?.map((edge,i)=><p key={i}><bdi>{edge.source}</bdi> · {t(edge.kind)} · <bdi>{edge.target}</bdi></p>)}
              </>:section==="Evidence Index"?<EvidenceIndex items={items} overview={overview}/>:
                <p>{t("From the accepted submission ·")} {short(row.snapshot_id)}</p>}
          </details>)}
          {preview.document&&<details><summary>{t("Document layout")}</summary>
            <DocumentPaper draft={{document:preview.document,summary:text}} source={source}/></details>}
          <code>{preview.preview_digest}</code>
          <PreviewTools/>
        </div>
        <div className="rvActions">{job?<strong role="status">{t("Preparing and verifying Word…")}</strong>:<>
          <small>{saved.correction_id?t("Replaces the current Word file after verification."):t("Issuing locks this revision.")}</small>
          <button data-issue-report className="rvPrimary" disabled={blocked||!!preview.issues.length}
            onClick={()=>perform("issue")}><CheckCircle2/>{saved.correction_id?t("Issue replacement"):t("Issue Word report")}</button>
        </>}</div>
      </article>:proof&&!assisting?
        <article className="rvCard liveProof">
          <h2><FileText/>{t("Live draft")} <small>{t("Not issued")}</small></h2>
          <div className="rvScroll"><section>
            <small><bdi>{row.reference}</bdi> · {t("Revision")} {saved.version}</small>
            <h3>{t("Executive summary")}</h3>
            <p dir="auto" data-proof-text>{text||"—"}</p>
            <h3>{t("Scope and Coverage")}</h3>
            <p>{t("Included ·")} {overview.scope.limits.join(" · ")}</p>
            <p>{t("Excluded ·")} {overview.scope.exclusions.join(" · ")||t("None")}</p>
            <h3>{t("Recommendations")} · {recommendations.length} / {items.length}</h3>
            {items.map((entry,i)=><section key={entry.item_id}>
              <button onClick={()=>{choose(i);showProof(false);}}><bdi>{findingCode(i)}</bdi> · <bdi>{entry.title}</bdi></button>
              <p dir="auto">{notes[entry.item_id]||"—"}</p>
            </section>)}
          </section></div>
          <div className="rvActions"><button onClick={()=>showProof(false)}>{t("Return to editor")}</button></div>
        </article>:assisting?<Assistance report={row} period={period} editor={saved} items={items}
        initial={index} guard={guard} back={()=>{assist(false);guard(false);}} update={next=>{
          commit(next);setText(next.working_text??"");setLayout(next.document??layout);
          annotate(Object.fromEntries(next.recommendations.map(r=>[r.item_id,r.body])));
        }}/>:<article className="rvCard">
        <h2>{t("Recommendations")} <small>{recommendations.length} {t("written ·")} {items.length} {t("items")}</small>
          <button data-next-missing disabled={missing<0||blocked}
            onClick={()=>choose((index+1+missing)%items.length)}>{t("Next unwritten")}</button></h2>
        <div className="rvScroll rvEdit">
          {!!items.length&&<progress className="k-progress" aria-label={t("Recommendations")} value={recommendations.length} max={items.length}/>}
          <label>{t("Accepted finding")}
            <select aria-label={t("Accepted finding")} value={index} onChange={e=>choose(Number(e.target.value))}>
              {items.map((r,i)=><option key={r.item_id} value={i}>{notes[r.item_id]?.trim()?"✓ ":""}{findingCode(i)} · {r.title}</option>)}
            </select>
          </label>
          {item&&<>
            <p>{item.values.filter(v=>["severity","verdict","priority"].includes(v.key)).map(v=>valueLabel(v,t)).join(" · ")} · {item.evidence.length} {item.evidence.length===1?t("citation"):t("citations")}</p>
            <button data-open-studio="action" disabled={blocked} onClick={()=>openStudio("action")}><FileText/>{t("Templates and expanded editor")}</button>
            <label>{saved.recommendations.some(r=>r.item_id===item.item_id&&r.provenance==="assisted"&&r.body===notes[item.item_id])
              ?t("Reviewed suggestion"):t("Manual recommendation")}
              <textarea ref={actionBox} data-action value={notes[item.item_id]??""} rows={5} maxLength={4000} disabled={blocked}
                onChange={e=>annotate({...notes,[item.item_id]:e.target.value})} placeholder={t("Describe the recommended action and verification.")}/>
            </label>
            <details key={item.item_id} data-report-sources="">
              <summary>{t("Source locations")} · {t("Accepted")} #{meta.submission.number}</summary>
              <FrozenSources index={sources} item={item}/>
            </details>
          </>}
        </div>
        <div className="rvActions">
          <button disabled={index===0} onClick={()=>choose(index-1)}>{t("Previous")}</button>
          <span>{index+1} {t("of")} {items.length}</span>
          <button data-assist hidden={!!saved.correction_id} disabled={blocked||changed||!!saved.correction_id} onClick={()=>assist(true)}>{t("Local assistant")}</button>
          <button disabled={index>=items.length-1} onClick={()=>choose(index+1)}>{t("Next item")}</button>
        </div>
      </article>}
    </div>
  </>;
}

// Copy only the current authorized preview. Untrusted report text stays plain text.
function PreviewTools(){
  const t=useText();
  const [message,notify]=useState("");
  return <div className="previewTools">
    <button type="button" onClick={async event=>{
      const sections=event.currentTarget.closest(".reportPaper")!.querySelectorAll("details");
      const markdown=Array.from(sections,section=>{
        const lines=Array.from(section.querySelectorAll("p"),p=>
          String(p.textContent).split("\n").map(line=>"    "+line).join("\n"));
        return ["## "+section.querySelector("summary")?.textContent,...lines].join("\n\n");
      }).join("\n\n");
      try{await navigator.clipboard.writeText(markdown);notify("Copied");}
      catch{notify("Could not copy");}
    }}>{t("Copy Markdown")}</button>
    <button type="button" onClick={()=>window.print()}>{t("Print preview")}</button>
    <small role="status">{message&&t(message)}</small>
  </div>;
}
