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
  const [stack,set]=useState<string[]>([]);
  const cursor=stack.at(-1)??"";
  const target=path+(path.includes("?")?"&":"?")+"limit=30"+(cursor?"&cursor="+encodeURIComponent(cursor):"");
  const {value,failed}=useResult(target,()=>api<Page<T>>(target));
  if(failed)return <p role="alert">Could not load this page. Refresh and try again.</p>;
  if(!value)return <p>Checking records…</p>;
  const next=value.next_cursor;
  return <><div className="kbScroll">{value.items.length?value.items.map(render):<p>No records in this view.</p>}</div>
    <footer><small>{value.total} {value.total===1?"record":"records"} · Page {stack.length+1}</small>
      <button disabled={!stack.length} onClick={()=>set(stack.slice(0,-1))}>Previous</button>
      <button disabled={!next} onClick={()=>next&&set([...stack,next])}>Next</button></footer></>;
}

function ImportForm({busy,save}:Controls){
  return <form className="kbForm" onSubmit={e=>{
    e.preventDefault();save({path:"knowledge/previews",body:new FormData(e.currentTarget)});
  }}>
    <h2>Preview a CSV</h2>
    <label>Source<select name="source"><option value="KEV">Known Exploited Vulnerabilities</option></select></label>
    <label>Source release<input name="source_release" defaultValue="v1" maxLength={64} required pattern="[A-Za-z0-9._\-]+"/></label>
    <label>CSV file<input data-csv name="file" type="file" accept=".csv" required/></label>
    <small>UTF-8 · Comma separated · Up to 8 MiB and 20,000 rows. Include a cveID column. Use YYYY-MM-DD for dateAdded and dueDate.</small>
    <button className="kbPrimary" data-preview disabled={busy}><FileUp/>Preview changes</button>
  </form>;
}

function ReviewBatch({row,busy,save}:{row:Batch}&Controls){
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
      <strong>{row.filename}</strong><span className="kbTag">{row.state}</span>
      <small>{row.source} · {row.source_release} · {stamp(row.created_at)}</small>
      <details><summary>Source &amp; fingerprint</summary><code>{row.sha256}</code>
        <p>UTF-8 · Comma · {row.columns.join(", ")}</p></details>
    </div>
    <div className="kbStats">{options.map(([key,title,n])=>
      <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}><b>{n}</b>{title}</button>)}</div>
    <Pages<ImportRow> key={filter} path={path+(filter?"?q="+filter:"")} render={item=>
      <details className="kbRecord" data-import-row key={item.ordinal}>
        <summary>#{item.ordinal}　{item.external_key||"Missing ID"}<span className="kbTag" data-status={item.disposition}>{item.disposition}</span></summary>
        {item.reason&&<p>{item.reason}</p>}
        {item.diff.map(d=><p key={d.field}><b>{d.field}</b> · {d.locator}<br/>{d.before??"—"} → {d.after??"—"}</p>)}
      </details>}/>
    {(preview||applied)&&<div className="kbAction">
      {impact.failed&&<p role="alert">Could not check newer revisions. Refresh before reversing.</p>}
      {Boolean(needsAck)&&<label><input type="checkbox" data-exclusions checked={ack} onChange={e=>confirm(e.target.checked)}/>
        {preview?"Exclude "+exclusions+" duplicate or rejected rows":"Keep "+newer+" newer revisions unchanged"}</label>}
      <input aria-label="Decision reason" data-import-reason placeholder="Reason for this decision" value={reason}
        onChange={e=>setReason(e.target.value)} maxLength={4000}/>
      <div>{preview&&<button disabled={busy||!reason.trim()} onClick={()=>saveAction("cancel")}>Cancel preview</button>}
        {preview?<button className="kbPrimary" data-apply disabled={busy||!reason.trim()||!!needsAck&&!ack}
          onClick={()=>saveAction("apply")}>Apply {row.additions+row.updates} changes</button>:
          <button data-reverse disabled={busy||!reason.trim()||newer===undefined||!!needsAck&&!ack}
            onClick={()=>saveAction("reverse")}><Undo2/>Reverse batch</button>}</div>
    </div>}
    {row.state==="reversed"&&<p>{row.reversed_count} compensating revisions · Earlier evidence retained</p>}
  </>;
}

function Suggestion({row,manager,period,busy,save}:Controls&{manager:boolean;row?:Proposal}){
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
  }}><h2>Suggest a term</h2>
    <label>Category<input name="category" maxLength={64} required/></label>
    <label>Term<input name="label" maxLength={200} required/></label>
    <label>Definition<textarea name="description" maxLength={4000} required/></label>
    <button className="kbPrimary" disabled={busy}>Send suggestion</button></form>;
  return <form className="kbForm" onSubmit={e=>{
    e.preventDefault();save({path:"proposals/"+row.id+"/decision",version:row.version,
      body:Object.fromEntries(new FormData(e.currentTarget))});
  }}>
    <h2>{row.label}</h2><small>{row.category} · {row.state}</small><p>{row.description}</p>
    {row.reason&&<p>Decision · {row.reason}</p>}
    {manager&&row.state==="pending"&&<>
      <label>Decision<select name="state" required value={state} onChange={e=>choose(e.target.value)}>
        <option value="">Choose decision</option><option value="accepted">Accept</option>
        <option value="merged">Merge with an existing term</option><option value="rejected">Reject</option></select></label>
      {state&&state!=="rejected"&&<><label>Matching dictionary entry<select required name="entry_id">
        <option value="">Choose a term</option>{editions.value?.map(t=>
          <option key={t.id} value={t.id}>{t.label} · {t.edition}</option>)}</select></label>
        {editions.failed&&<p role="alert">Could not verify current dictionary terms.</p>}
        <Link to="/dictionary">Manage dictionary entries</Link></>}
      <label>Reason<textarea required name="reason" maxLength={4000}/></label>
      <button className="kbPrimary" disabled={busy}>Record decision</button>
    </>}
  </form>;
}

export function Knowledge({session}: {session:Session}){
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
      if(!busy&&window.confirm("Discard your unsaved changes?"))blocker.proceed();else blocker.reset();
    }
  },[blocker,busy]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[dirty,busy]);
  useEffect(()=>{select(undefined);mark(false);fail("");pending.current=null;},[tab]);
  function pick(item?:typeof selection){
    if(busy||dirty&&!window.confirm("Discard your unsaved changes?"))return;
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
    <header><Database/><h1>Knowledge</h1>
      {tabs.map(t=><button key={t} aria-pressed={t===tab} disabled={busy}
        onClick={()=>t!==tab&&setParams({tab:t})}>{t}</button>)}
      {tab==="Imports"&&<button className="kbPrimary" data-new-import onClick={()=>pick("new")}><FileUp/>Import CSV</button>}
      {tab==="Suggestions"&&!manager&&<button className="kbPrimary" onClick={()=>pick("new")}><MessageSquarePlus/>Suggest a term</button>}
      {tab==="References"&&!manager&&<button className="kbPrimary" data-suggest onClick={()=>setParams({tab:"Suggestions"})}>My suggestions</button>}
    </header>
    <div className="kbPanels">
      <section className="kbPane">
        <h2><History/>{tab==="Deadlines"?"Client policies":tab==="Imports"?"Import history":tab==="References"?"Reference revisions":"Term suggestions"}</h2>
        {tab==="References"&&<form className="kbSearch" onSubmit={e=>{
          e.preventDefault();filter(String(new FormData(e.currentTarget).get("q")).trim());pick();
        }}><input name="q" aria-label="Reference ID" placeholder="Find a CVE…" maxLength={120}/><button>Search</button></form>}
        <Pages<Batch|Reference|Proposal|Client> path={path} key={path+revision} render={r=>
          <button className="kbSelect" key={r.id} aria-pressed={r.id===detail?.id} onClick={()=>pick(r)}>
            <span className="kbTag">{"active" in r?(r.active?"Active":"Inactive"):"state" in r?r.state:r.action}</span>
            <strong>{"active" in r?r.name:"filename" in r?r.filename:"label" in r?r.label:r.external_key}</strong>
            <small>{"active" in r?r.reference:"created_at" in r?r.total+" rows · "+stamp(r.created_at):"label" in r?r.category:r.source+" · revision "+r.revision}</small>
          </button>}/>
      </section>
      <section className="kbPane kbRight" aria-busy={busy} key={tab+revision+(detail?.id??selection??"")}
        onChange={()=>{mark(true);pending.current=null;}}>
        {selection&&<button aria-label="Close detail" className="kbClose" onClick={()=>pick()}><X/></button>}
        {error&&<p role="alert">{error}</p>}
        {!selection?<div className="kbEmpty"><Database/><h2>{tab==="Imports"?"Review a CSV before publishing":"Select a record"}</h2>
          <p>{tab==="Imports"?"Choose a batch or import a KEV file to check new, updated and excluded rows.":"Open an item to inspect its details."}</p></div>:
          selection==="new"?(tab==="Imports"&&manager?<ImportForm {...control}/>:!manager&&tab==="Suggestions"?<Suggestion {...control} manager={false}/>:null):
          "active" in selection?<Policies client={selection} {...control}/>:
          "filename" in selection?<ReviewBatch row={selection} {...control}/>:
          "label" in selection?<Suggestion {...control} row={selection} manager={manager}/>:
          <article className="kbForm"><h2>{selection.external_key}</h2><small>{selection.action} · Revision {selection.revision}</small>
            {selection.values.map(v=><div key={v.key}><strong>{v.key}</strong><p>{v.value||"—"}</p></div>)}</article>}
      </section>
    </div>
  </section>;
}
