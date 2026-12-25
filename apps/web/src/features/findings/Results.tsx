import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {Link,useLocation,useNavigationType,useSearchParams} from "react-router";
import {GitCompare,RefreshCw,Search,ShieldCheck,ShieldQuestion,X} from "lucide-react";
import {Compare} from "./Compare";
import {Details} from "./Details";
import {Pager,pageSize,usePosition,type Positions} from "./navigation";
import {Fault} from "../access/api";
import {assignment, context, destination, filters, levels, register, reset, short, useResult, useTotals, type Change, type Reference} from "./data";
import "./results.css";

type Props={analyst:boolean};
export function Results({analyst}:Props){
  const [query]=useSearchParams();
  const caseId=query.get("case")??"",period=query.get("period")??"";
  return <Desk key={JSON.stringify([caseId,period])} scope={{caseId,period}} analyst={analyst}/>;
}

function Desk({scope,analyst}:Props & {scope:Reference}){
  const [query,go]=useSearchParams();
  const {caseId,period}=scope;
  const positions=useRef<Positions>(new Map());
  const [revision,refresh]=useState(0);
  const reload=()=>refresh(n=>n+1);
  const {key,state}=useLocation(), action=useNavigationType();
  const previous=useRef(key);
  // A blocked POP never commits a location. Only recheck after the router accepts the move.
  useLayoutEffect(()=>{
    if(previous.current!==key&&(action==="POP"||action==="REPLACE"&&state?.refresh))reload();
    previous.current=key;
  },[key,action,state]);
  const {value,failed}=useResult("context:"+revision,signal=>context(scope,signal));
  const compare=analyst && query.get("view")==="compare";
  const [opened,remember]=useState(compare);
  useEffect(()=>{if(compare)remember(true);},[compare]);
  const change:Change=(changes,replace=false)=>go(destination(query,changes),{replace,preventScrollReset:true});

  // Keep unsaved work mounted behind a closed gate on tab switches. Revocation clears it.
  const [masked,mask]=useState(document.hidden||!navigator.onLine);
  const [interrupted,interrupt]=useState(false);
  const [retry,requestCheck]=useState(0);
  useEffect(()=>{
    let check:AbortController|undefined;
    function resume(){
      check?.abort();
      interrupt(false);
      mask(true);
      if(document.hidden||!navigator.onLine)return;
      check=new AbortController();
      const {signal}=check;
      assignment(scope).then(job=>{
        if(signal.aborted)return;
        if(job)mask(false);else revoke();
      }).catch(error=>{
        if(signal.aborted)return;
        if(error instanceof Fault&&[401,403,404].includes(error.status))revoke();
        else interrupt(true);
      });
    }
    function revoke(){
      check?.abort();
      positions.current.clear();
      interrupt(false);
      mask(document.hidden||!navigator.onLine);
      reload();
    }
    if(retry)resume();
    window.addEventListener("live-revoked",revoke);
    window.addEventListener("online",resume);
    window.addEventListener("offline",resume);
    document.addEventListener("visibilitychange",resume);
    return ()=>{
      check?.abort();
      window.removeEventListener("live-revoked",revoke);
      window.removeEventListener("online",resume);
      window.removeEventListener("offline",resume);
      document.removeEventListener("visibilitychange",resume);
    };
  },[caseId,period,retry]);
  if(failed)return <p role="alert">Unable to verify this engagement. <button onClick={reload}>Retry</button></p>;
  const job=value?.job;
  return <>
    {interrupted?<p role="alert">Assignment check interrupted. <button onClick={()=>requestCheck(n=>n+1)}>Retry</button></p>:
      (!value||masked)&&<p role="status">Checking assignment…</p>}
    <section className="frDesk" hidden={masked||!value} inert={masked||!value}>
    {job&&<div className="frLine frTop">
      <h1>Findings</h1><span>{job.client_name} / {job.reference} · {job.name}</span>
      <button onClick={()=>go(query,{replace:true,state:{refresh:true}})} aria-label="Refresh findings"><RefreshCw/></button>
      {analyst&&!compare&&<button className="frPrimary" data-compare onClick={()=>change({view:"compare"})}>
        <GitCompare/>Compare batches</button>}
    </div>}
    {(compare||opened)&&<Compare active={!!value&&compare} path={"engagements/"+caseId}
      period={period} change={change} batches={value?.batches??[]}/>}
    {value&&!compare&&<List analyst={analyst} positions={positions.current} scope={scope}
      data={value} change={change} reload={reload}/>}
    </section>
  </>;
}

type ListProps={positions:Positions;analyst:boolean;scope:Reference;data:Awaited<ReturnType<typeof context>>;change:Change;reload:()=>void};
function List({positions,scope,data,change,reload,analyst}:ListProps){
  const [query]=useSearchParams();
  const {path,batches}=data;
  const term=query.get("q")??"";
  const [text,search]=useState(term);
  useEffect(()=>search(term),[term]);
  const selected=query.get("finding"), level=query.get("severity"), verdict=query.get("verdict");
  const params=new URLSearchParams([...query].filter(([name])=>filters.includes(name)));
  const suffix=params.size?"?"+params:"";
  const {value,failed}=useResult(suffix,signal=>register(path,scope.period,suffix,signal));
  const rows=value?.rows??[], counts=useTotals(path+"/summary"+suffix,scope.period,value?.counts);
  const {split,remember,saved}=usePosition(positions,!!value,selected);
  const index=selected?rows.findIndex(item=>item.id===selected):-1;
  const requested=Number(query.get("page"));
  const last=Math.ceil(rows.length/pageSize);
  const page=index>=0?Math.floor(index/pageSize)+1:
    Number.isSafeInteger(requested)&&requested>0?Math.min(requested,last||1):1;
  const visible=rows.slice((page-1)*pageSize,page*pageSize);
  const target=selected?rows[index]:visible.find(item=>item.id===saved?.finding)??visible[0];
  const clear=()=>change({...reset,...Object.fromEntries(filters.map(k=>[k,""]))});
  const evidence="/files?"+new URLSearchParams({case:scope.caseId,period:scope.period});
  return <>
    <div className="frTotals" aria-live="polite">
      <span><b>{counts?.rows??"—"}</b> Records</span>
      <button aria-pressed={!verdict} onClick={()=>change({...reset,verdict:""})}>
        <b>{counts?.unique_findings??"—"}</b> Findings</button>
      <button aria-pressed={verdict==="confirmed"} onClick={()=>change({...reset,verdict:verdict==="confirmed"?"":"confirmed"})}>
        <ShieldCheck/><b>{counts?.confirmed??"—"}</b> Confirmed</button>
      <Link to={evidence}>{!counts?"Checking evidence…":counts.rows===null?"Awaiting readings":
        counts.partial?"Partial evidence":"Applied evidence"}</Link>
    </div>
    <div className="frTools">
      <div className="frQuery"><Search/><input type="search" value={text} maxLength={120} aria-label="Search findings"
        placeholder="Title, definition or asset" onChange={e=>search(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter")change({...reset,q:text.trim()});}}/>
        <button onClick={()=>change({...reset,q:text.trim()})}>Search</button></div>
      <select aria-label="Verdict" value={verdict??""} onChange={e=>change({...reset,verdict:e.target.value})}>
        <option value="">All verdicts</option>
        {["pending","potential","confirmed","false_positive","inconclusive"].map(v=>
          <option key={v} value={v}>{v.replace("_"," ")}</option>)}
      </select>
      <div className="frLevels" aria-label="Source severity">
        {levels.map(key=><button key={key} data-level={key} aria-pressed={level===key}
          onClick={()=>change({...reset,severity:key===level?"":key})}>{key}</button>)}
      </div>
      {!!params.size&&<button onClick={clear} aria-label="Clear filters"><X/></button>}
    </div>
    <div ref={split} className="frSplit" onClickCapture={remember}>
      <section className="frList">
        <div className="frLine"><h3>{params.size?"Filtered findings":"All findings"} · {value?.counts.unique_findings??"—"}</h3>
          {counts&&counts!==value?.counts&&<small>Live totals · Refresh to update the list</small>}
          {filters.slice(3).map(key=>params.has(key)&&<button key={key} onClick={()=>change({...reset,[key]:""})}>
            {key.replace("_id","")} {short(params.get(key)!)} <X/></button>)}</div>
        {failed?<p role="alert">Could not load findings. <button onClick={reload}>Retry</button></p>:
          !value?<p role="status">Loading findings…</p>:!rows.length?<div className="frEmpty">
            <ShieldQuestion/><h2>{params.size?"No matching findings":"No findings yet"}</h2>
            <p>{counts?.rows===null?"No applied reading in this scope. Totals are unknown.":counts?.partial?"Some evidence is missing or incomplete.":"No results in applied readings."}</p>
            {params.size?<button onClick={clear}>Clear filters</button>:<Link to={evidence}>View evidence</Link>}</div>:
          <div className="frScroll"><table><thead><tr><th>Finding</th><th>Severity</th><th>Verdict</th></tr></thead>
            <tbody>{visible.map(item=><tr key={item.id} aria-selected={item.id===target?.id}>
              <td><Link data-finding={item.id} preventScrollReset
                to={destination(query,{...reset,page:String(page),finding:item.id})}>
                <bdi>{item.title}</bdi><small>{item.priority?"P"+item.priority+" · ":""}{short(item.id)}</small></Link></td>
              <td><span className="frBadge" data-level={item.severity}>{item.severity}</span></td>
              <td>{item.verdict.replace("_"," ")}</td></tr>)}</tbody>
          </table></div>}
        <Pager page={page} total={rows.length}/>
      </section>
      <aside className="frDetail">{target?<Details saved={saved} analyst={analyst} reload={reload} active={target} key={target.id} id={target.id} batches={batches} scope={scope} change={change}/>:
        <p>{selected?"Selection unavailable. Choose a visible finding.":"Select a finding to inspect its evidence."}</p>}
      </aside>
    </div>
  </>;
}
