import {SectionTitle} from "../SectionTitle";
import {useText} from "../../locale";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {Link,useBlocker,useSearchParams} from "react-router";
import {Database,FileUp,History,MessageSquarePlus,Undo2,X} from "lucide-react";
import {Policies} from './Policies';
import type {Client,Session,Import as Batch,ImportRow,Reference,Proposal,Dictionary,Entry} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {all} from "../assets/data";
import {useResult,stamp} from "../findings/data";
import "./knowledge.css";

type Page<T>={items:T[];total:number;next_cursor:string|null};
type Write={path:string;body:object;version?:number};
type Controls={period:string;busy:boolean;save:(command:Write)=>void};
const root="knowledge/batches";

/** Page the original server result and isolate the cursor stack per filter. */
function Pages<T>({path,render}:{path:string;render:(row:T)=>ReactNode}){
  const t=useText();
  const [stack,set]=useState<string[]>([]);
  const cursor=stack.at(-1)??"";
  const target=path+(path.includes("?")?"&":"?")+"limit=30"+(cursor?"&cursor="+encodeURIComponent(cursor):"");
  const {value,failed}=useResult(target,()=>api<Page<T>>(target));
  if(failed)return <p role="alert">{t("Could not load this page. Refresh and try again.")}</p>;
  if(!value)return <p>{t("Checking records…")}</p>;
  const next=value.next_cursor;
  return <><div className="kbScroll">{value.items.length?value.items.map(render):<p>{t("No records in this view.")}</p>}</div>
    <footer><small>{value.total} {value.total===1?t("record"):t("records")} {t("· Page")} {stack.length+1}</small>
      <button disabled={!stack.length} onClick={()=>set(stack.slice(0,-1))}>{t("Previous")}</button>
      <button disabled={!next} onClick={()=>next&&set([...stack,next])}>{t("Next")}</button></footer></>;
}

function ImportForm({busy,save}:Controls){
  const [valid,setValid]=useState<boolean>();
  // The local check is for feedback only. The server validates all rows before publication.
  const header="cveID,vendorProject,product,vulnerabilityName,dateAdded,dueDate";
  const t=useText();
  return <form className="kbForm" onSubmit={e=>{
    e.preventDefault();if(!valid||busy)return;save({path:"knowledge/previews",body:new FormData(e.currentTarget)});
  }}>
    <h2>{t("Preview a CSV")}</h2>
    <div className="kbHint"><strong>{t("Only a preview. No changes are applied until you confirm.")}</strong>
      <a download="kev-template.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent(header+"\r\n")}>{t("Download CSV template")}</a></div>
    <input type="hidden" name="source" value="KEV"/><p>{t("KEV · UTF-8 CSV with cveID. Use commas or semicolons. For asset files, open Evidence.")}</p>
    <label>{t("Source release")}<input dir="ltr" disabled={busy} name="source_release" defaultValue="v1" maxLength={64} required pattern="[A-Za-z0-9._\-]+"/></label>
    <label>{t("CSV file")}<input data-csv name="file" type="file" accept=".csv" required disabled={busy}
      onChange={e=>{
        const file=e.currentTarget.files?.[0];
        setValid(file?file.size>0&&file.size<=8*1024*1024&&file.name.toLowerCase().endsWith(".csv"):undefined);
      }}/></label>
    {valid===false&&<p role="alert">{t("Choose a non-empty CSV file up to 8 MiB.")}</p>}
    <small>{t("UTF-8 · Comma separated · Up to 8 MiB and 20,000 rows. Include a cveID column. Use YYYY-MM-DD for dateAdded and dueDate.")}</small>
    <button className="kbPrimary" data-preview disabled={busy||!valid}><FileUp/>{t("Preview changes")}</button>
  </form>;
}

function ReviewBatch({row,busy,save}:{row:Batch}&Controls){
  const t=useText();
  const [reason,setReason]=useState(""), [ack,confirm]=useState(false),[filter,setFilter]=useState("");
  const path=root+"/"+row.id+"/rows";
  const preview=row.state==="preview", applied=row.state==="applied";
  const exclusions=row.duplicates+row.rejected;
  const impact=useResult(row.id+row.version,()=>applied?api<Page<ImportRow>>(path+"?q=newer&limit=1"):Promise.resolve(null));
  const newer=impact.value?.total;
  const needsAck=preview?exclusions:newer;
  const saveAction=(action:string)=>save({path:root+"/"+row.id+"/decision",version:row.version,
    body:{action,reason,sha256:row.sha256,...(action==="apply"?{acknowledge_exclusions:ack}:{}),
      ...(action==="reverse"?{preserve_newer:ack}:{})}});
  const options:[string,string,number][]=[["","All rows",row.total],["add","New",row.additions],
    ["update","Updates",row.updates],["duplicate","Duplicates",row.duplicates],["reject","Rejected",row.rejected]];
  if(applied&&newer) options.push(["newer","Newer",newer]);
  return <>
    <div className="kbMeta">
      <strong><bdi>{row.filename}</bdi></strong><span className="kbTag">{t(row.state)}</span>
      <small><bdi dir="ltr">{row.source} · {row.source_release}</bdi> · <bdi>{stamp(row.created_at)}</bdi></small>
      <details><summary>{t("Source & fingerprint")}</summary><code>{row.sha256}</code>
        <p>{t("UTF-8 · Comma ·")} {row.columns.join(", ")}</p></details>
    </div>
    <div className="kbStats">{options.map(([key,title,n])=>
      <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}><b>{n}</b>{t(title)}</button>)}</div>
    <Pages<ImportRow> key={filter} path={path+(filter?"?q="+filter:"")} render={item=>
      <details className="kbRecord" data-import-row key={item.ordinal}>
        <summary>#{item.ordinal}　<bdi>{item.external_key||t("Missing ID")}</bdi><span className="kbTag" data-status={item.disposition}>{t(item.disposition)}</span></summary>
        {item.reason&&<p>{t(item.reason)}</p>}
        {item.diff.map(d=><div className="kbDifference" key={d.field}>
          <strong><bdi>{d.field}</bdi> · {d.locator.replace(/^line /,t("line "))}</strong>
          <div><small>{t("Before change")}</small><bdi>{d.before??"—"}</bdi></div>
          <div><small>{t("After change")}</small><bdi>{d.after??"—"}</bdi></div>
        </div>)}
      </details>}/>
    {(preview||applied)&&<div className="kbAction">
      {impact.failed&&<p role="alert">{t("Could not check newer revisions. Refresh before reversing.")}</p>}
      {Boolean(needsAck)&&<label><input type="checkbox" disabled={busy} data-exclusions checked={ack} onChange={e=>confirm(e.target.checked)}/>
        {preview?t("Exclude ")+exclusions+t(" duplicate or rejected rows"):t("Keep ")+newer+t(" newer revisions unchanged")}</label>}
      <input dir="auto" disabled={busy} aria-label={t("Decision reason")} data-import-reason placeholder={t("Reason for this decision")} value={reason}
        onChange={e=>setReason(e.target.value)} maxLength={4000}/>
      <div>{preview&&<button disabled={busy||!reason.trim()} onClick={()=>saveAction("cancel")}>{t("Cancel preview")}</button>}
        {preview?<button className="kbPrimary" data-apply disabled={busy||!reason.trim()||!!needsAck&&!ack}
          onClick={()=>saveAction("apply")}>{t("Apply")} {row.additions+row.updates} {t("changes")}</button>:
          <button data-reverse disabled={busy||!reason.trim()||newer===undefined||!!needsAck&&!ack}
            onClick={()=>saveAction("reverse")}><Undo2/>{t("Reverse batch")}</button>}</div>
    </div>}
    {row.state==="reversed"&&<p>{row.reversed_count} {t("compensating revisions · Earlier evidence retained")}</p>}
  </>;
}

function Suggestion({row,manager,period,busy,save}:Controls&{manager:boolean;row?:Proposal}){
  const t=useText();
  const [state,choose]=useState("");
  const editions=useResult(row?.id??"new",async signal=>{
    if(!manager||!row||row.state!=="pending")return [];
    const versions=await all<Dictionary>("dictionaries",period,signal);
    return (await Promise.all(versions.filter(v=>v.state!=="retired").map(async v=>{
      const entries=await all<Entry>("dictionaries/"+v.id+"/entries",period,signal);
      return entries.filter(item=>item.category===row.category).map(item=>({...item,edition:v.state}));
    }))).flat();
  });
  if(!row)return <form className="kbForm" onSubmit={e=>{
    e.preventDefault();save({path:"proposals",body:Object.fromEntries(new FormData(e.currentTarget))});
  }}><h2>{t("Suggest a term")}</h2>
    <label>{t("Category")}<input name="category" maxLength={64} required/></label>
    <label>{t("Term")}<input name="label" maxLength={200} required/></label>
    <label>{t("Definition")}<textarea name="description" maxLength={4000} required/></label>
    <button className="kbPrimary" disabled={busy}>{t("Send suggestion")}</button></form>;
  return <form className="kbForm" onSubmit={e=>{
    e.preventDefault();save({path:"proposals/"+row.id+"/decision",version:row.version,
      body:Object.fromEntries(new FormData(e.currentTarget))});
  }}>
    <h2>{row.label}</h2><small>{row.category} · {t(row.state)}</small><p>{row.description}</p>
    {row.reason&&<p>{t("Decision ·")} {row.reason}</p>}
    {manager&&row.state==="pending"&&<>
      <label>{t("Decision")}<select name="state" required value={state} onChange={e=>choose(e.target.value)}>
        <option value="">{t("Choose decision")}</option><option value="accepted">{t("Accept")}</option>
        <option value="merged">{t("Merge with an existing term")}</option><option value="rejected">{t("Reject")}</option></select></label>
      {state&&state!=="rejected"&&<><label>{t("Matching dictionary entry")}<select required name="entry_id">
        <option value="">{t("Choose a term")}</option>{editions.value?.map(entry=>
          <option key={entry.id} value={entry.id}>{entry.label} · {t(entry.edition)}</option>)}</select></label>
        {editions.failed&&<p role="alert">{t("Could not verify current dictionary terms.")}</p>}
        <Link to="/dictionary">{t("Manage dictionary entries")}</Link></>}
      <label>{t("Reason")}<textarea required name="reason" maxLength={4000}/></label>
      <button className="kbPrimary" disabled={busy}>{t("Record decision")}</button>
    </>}
  </form>;
}

export function Knowledge({session}: {session:Session}){
  const t=useText();
  const manager=session.user.role==="manager";
  const [params,setParams]=useSearchParams();
  const tabs=manager?["Imports","References","Suggestions","Deadlines"]:["References","Suggestions"];
  const tab=tabs.find(name=>name===params.get("tab"))??tabs[0];
  const [selection,select]=useState<Batch|Proposal|Reference|Client|"new">();
  const [revision,reload]=useState(0),[busy,wait]=useState(false),[error,fail]=useState("");
  const [dirty,mark]=useState(false);
  const [search,filter]=useState("");
  const pending=useRef<{identity:string;key:string}|null>(null);
  const path=tab==="Deadlines"?"clients":tab==="Imports"?root:tab==="Suggestions"?"proposals":"knowledge/revisions"+(search?"?q="+encodeURIComponent(search):"");
  const blocker=useBlocker(dirty||busy);
  useEffect(()=>{
    if(blocker.state==="blocked"){
      if(!busy&&window.confirm(t("Discard your unsaved changes?")))blocker.proceed();else blocker.reset();
    }
  },[blocker,busy,t]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[dirty,busy]);
  useEffect(()=>{select(undefined);mark(false);fail("");pending.current=null;},[tab]);
  function pick(item?:typeof selection){
    if(busy||dirty&&!window.confirm(t("Discard your unsaved changes?")))return;
    select(item);mark(false);fail("");pending.current=null;
  }
  async function save({path,body,version}:Write){
    if(busy)return;
    const identity=JSON.stringify([path,version,body]);
    if(pending.current?.identity!==identity)pending.current={identity,key:crypto.randomUUID()};
    wait(true);fail("");
    try {
      const result=await api<Batch|Proposal>(path,{method:"POST",key:pending.current.key,body,version,period:session.period_id});
      pending.current=null;mark(false);if(tab!=="Deadlines")select(result);reload(n=>n+1);
    } catch(err){
      if(err instanceof Fault){
        pending.current=null;
        fail(err.problem.code==="invalid_transition"||err.problem.code==="version_conflict"?
          "The source or record changed. Refresh and check a new preview.":"Could not save. Check the fields and file format.");
      }else fail("Response not confirmed. Retry without changes to check the same request.");
    } finally {wait(false);}
  }
  const control={period:session.period_id,busy,save};
  const detail=selection&&selection!=="new"?selection:undefined;
  return <section className="kbDesk">
    <header><SectionTitle area="knowledge">{t("Knowledge")}</SectionTitle>
      {tabs.map(name=><button key={name} aria-pressed={name===tab} disabled={busy}
        onClick={()=>name!==tab&&setParams({tab:name})}>{t(name)}</button>)}
      {tab==="Imports"&&<button className="kbPrimary" data-new-import onClick={()=>pick("new")}><FileUp/>{t("Import CSV")}</button>}
      {tab==="Suggestions"&&!manager&&<button className="kbPrimary" onClick={()=>pick("new")}><MessageSquarePlus/>{t("Suggest a term")}</button>}
      {tab==="References"&&!manager&&<button className="kbPrimary" data-suggest onClick={()=>setParams({tab:"Suggestions"})}>{t("My suggestions")}</button>}
    </header>
    <div className="kbPanels">
      <section className="kbPane">
        <h2><History/>{tab==="Deadlines"?t("Client policies"):tab==="Imports"?t("Import history"):tab==="References"?t("Reference revisions"):t("Term suggestions")}</h2>
        {tab==="References"&&<form className="kbSearch" onSubmit={e=>{
          e.preventDefault();filter(String(new FormData(e.currentTarget).get("q")).trim());pick();
        }}><input name="q" aria-label={t("Reference ID")} placeholder={t("Find a CVE…")} maxLength={120}/><button>{t("Search")}</button></form>}
        <Pages<Batch|Reference|Proposal|Client> path={path} key={path+revision} render={r=>
          <button className="kbSelect" key={r.id} aria-pressed={r.id===detail?.id} onClick={()=>pick(r)}>
            <span className="kbTag">{t("active" in r?(r.active?"Active":"Inactive"):"state" in r?r.state:r.action)}</span>
            <strong><bdi>{"active" in r?r.name:"filename" in r?r.filename:"label" in r?r.label:r.external_key}</bdi></strong>
            <small>{"active" in r?r.reference:"created_at" in r?r.total+t(" rows · ")+stamp(r.created_at):"label" in r?r.category:r.source+t(" · revision ")+r.revision}</small>
          </button>}/>
      </section>
      <section className="kbPane kbRight" aria-busy={busy} key={tab+revision+(detail?.id??selection??"")}
        onChange={()=>{mark(true);pending.current=null;}}>
        {selection&&<button aria-label={t("Close detail")} className="kbClose" onClick={()=>pick()}><X/></button>}
        {error&&<p role="alert">{t(error)}</p>}
        {!selection?<div className="kbEmpty"><Database/><h2>{tab==="Imports"?t("Review a CSV before publishing"):t("Select a record")}</h2>
          <p>{tab==="Imports"?t("Choose a batch or import a KEV file to check new, updated and excluded rows."):t("Open an item to inspect its details.")}</p></div>:
          selection==="new"?(tab==="Imports"&&manager?<ImportForm {...control}/>:!manager&&tab==="Suggestions"?<Suggestion {...control} manager={false}/>:null):
          "active" in selection?<Policies client={selection} {...control}/>:
          "filename" in selection?<ReviewBatch row={selection} {...control}/>:
          "label" in selection?<Suggestion {...control} row={selection} manager={manager}/>:
          <article className="kbForm"><h2>{selection.external_key}</h2><small>{t(selection.action)} {t("· Revision")} {selection.revision}</small>
            {selection.values.map(v=><div key={v.key}><strong>{v.key}</strong><p>{v.value||"—"}</p></div>)}</article>}
      </section>
    </div>
  </section>;
}
