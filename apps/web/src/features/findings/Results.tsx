import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {GitCompare,RefreshCw,Search,ShieldCheck,ShieldQuestion,X} from "lucide-react";
import {Compare} from "./Compare";
import {Details} from "./Details";
import {context, filters, levels, register, reset, short, useResult, type Change, type Reference} from "./data";
import "./results.css";

type Props={analyst:boolean};
export function Results({analyst}:Props){
  const [query]=useSearchParams();
  const caseId=query.get("case")??"",period=query.get("period")??"";
  const [revision,refresh]=useState(0), [hidden,mask]=useState(document.hidden);
  useEffect(()=>{
    function invalidate(){
      mask(document.hidden||!navigator.onLine);
      refresh(n=>n+1);
    }
    const events=["live-revoked","online","offline"];
    events.forEach(name=>window.addEventListener(name,invalidate));
    document.addEventListener("visibilitychange",invalidate);
    return ()=>{
      events.forEach(name=>window.removeEventListener(name,invalidate));
      document.removeEventListener("visibilitychange",invalidate);
    };
  },[]);
  if(hidden)return <p role="status">Waiting to verify your assignment…</p>;
  return <Desk key={[caseId,period,revision].join(":")} scope={{caseId,period}} analyst={analyst}
    reload={()=>refresh(n=>n+1)}/>;
}

function Desk({scope,analyst,reload}:Props & {scope:Reference;reload:()=>void}){
  const [query,go]=useSearchParams();
  const {caseId,period}=scope;
  const {value,failed}=useResult("context",signal=>context(scope,signal));
  const compare=analyst && query.get("view")==="compare";
  const [opened,remember]=useState(compare);
  useEffect(()=>{if(compare)remember(true);},[compare]);
  const change:Change=(changes,replace=false)=>{
    const next=new URLSearchParams(query);
    for(const [name,text] of Object.entries(changes))if(text)next.set(name,text);else next.delete(name);
    go(next,{replace,preventScrollReset:true});
  };
  if(failed)return <p role="alert">Unable to verify this engagement. <button onClick={reload}>Retry</button></p>;
  if(!value)return <p role="status">Checking assignment…</p>;
  const {job,path,batches}=value;
  return <section className="frDesk">
    <div className="frLine frTop">
      <h1>Findings</h1><span>{job.client_name} / {job.reference} · {job.name}</span>
      <button onClick={reload} aria-label="Refresh findings"><RefreshCw/></button>
      {analyst&&!compare&&<button className="frPrimary" data-compare onClick={()=>change({view:"compare"})}>
        <GitCompare/>Compare batches</button>}
    </div>
    {(compare||opened)&&<Compare active={compare} path={path} period={period} change={change} batches={batches}/>}
    {!compare&&<List analyst={analyst} scope={{caseId,period}} data={value} change={change} reload={reload}/>}
  </section>;
}

type ListProps={analyst:boolean;scope:Reference;data:Awaited<ReturnType<typeof context>>;change:Change;reload:()=>void};
function List({scope,data,change,reload,analyst}:ListProps){
  const [query]=useSearchParams();
  const {path,batches}=data;
  const term=query.get("q")??"";
  const [text,search]=useState(term);
  useEffect(()=>search(term),[term]);
  const selected=query.get("finding"), level=query.get("severity"), verdict=query.get("verdict");
  const params=new URLSearchParams([...query].filter(([name])=>filters.includes(name)));
  const suffix=params.size?"?"+params:"";
  const {value,failed}=useResult(suffix,signal=>register(path,scope.period,suffix,signal));
  const rows=value?.rows??[], counts=value?.counts;
  const target=selected?rows.find(item=>item.id===selected):rows[0];
  const clear=()=>change({...reset,...Object.fromEntries(filters.map(k=>[k,""]))});
  const evidence="/files?"+new URLSearchParams({case:scope.caseId,period:scope.period});
  useEffect(()=>{
    if(selected && value)document.querySelector<HTMLElement>(".frList [aria-selected=true]")?.scrollIntoView({block:"nearest"});
  },[selected,value]);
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
    <div className="frSplit">
      <section className="frList">
        <div className="frLine"><h3>{params.size?"Filtered findings":"All findings"} · {counts?.unique_findings??"—"}</h3>
          {filters.slice(3).map(key=>params.has(key)&&<button key={key} onClick={()=>change({...reset,[key]:""})}>
            {key.replace("_id","")} {short(params.get(key)!)} <X/></button>)}</div>
        {failed?<p role="alert">Could not load findings. <button onClick={reload}>Retry</button></p>:
          !value?<p role="status">Loading findings…</p>:!rows.length?<div className="frEmpty">
            <ShieldQuestion/><h2>{params.size?"No matching findings":"No findings yet"}</h2>
            <p>{counts?.rows===null?"No applied reading in this scope. Totals are unknown.":counts?.partial?"Some evidence is missing or incomplete.":"No results in applied readings."}</p>
            {params.size?<button onClick={clear}>Clear filters</button>:<Link to={evidence}>View evidence</Link>}</div>:
          <div className="frScroll"><table><thead><tr><th>Finding</th><th>Severity</th><th>Verdict</th></tr></thead>
            <tbody>{rows.map(item=><tr key={item.id} aria-selected={item.id===target?.id}>
              <td><button data-finding onClick={()=>change({...reset,finding:item.id})}>
                <bdi>{item.title}</bdi><small>{item.priority?"P"+item.priority+" · ":""}{short(item.id)}</small></button></td>
              <td><span className="frBadge" data-level={item.severity}>{item.severity}</span></td>
              <td>{item.verdict.replace("_"," ")}</td></tr>)}</tbody>
          </table></div>}
      </section>
      <aside className="frDetail">{target?<Details analyst={analyst} reload={reload} active={target} key={target.id} id={target.id} batches={batches} scope={scope} change={change}/>:
        <p>{selected?"Selection unavailable. Choose a visible finding.":"Select a finding to inspect its evidence."}</p>}
      </aside>
    </div>
  </>;
}
