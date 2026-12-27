import {SectionTitle} from "../SectionTitle";
import {WorkspacePanel} from "../shell/WorkspacePanel";
import {useText} from "../../locale";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {Link,useLocation,useNavigationType,useSearchParams} from "react-router";
import {GitCompare,RefreshCw} from "lucide-react";
import {Compare} from "./Compare";
import {Details} from "./Details";
import {Register} from "./Register";
import {encodeOrder,ordering} from "./order";
import {Positions} from "./navigation";
import {Fault} from "../access/api";
import {assignment, context, destination, filters, register, useResult, useTotals, type Change, type Reference} from "./data";
import "./results.css";

type Props={analyst:boolean};
export function Results({analyst}:Props){
  const [query]=useSearchParams();
  const caseId=query.get("case")??"",period=query.get("period")??"";
  return <Desk key={JSON.stringify([caseId,period])} scope={{caseId,period}} analyst={analyst}/>;
}

function Desk({scope,analyst}:Props & {scope:Reference}){
  const t=useText();
  const [query,go]=useSearchParams();
  const {caseId,period}=scope;
  const positions=useRef<Positions>(new Positions());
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
  if(failed)return <p role="alert">{t("Unable to verify this engagement.")} <button onClick={reload}>{t("Retry")}</button></p>;
  const job=value?.job;
  return <>
    {interrupted?<p role="alert">{t("Assignment check interrupted.")} <button onClick={()=>requestCheck(n=>n+1)}>{t("Retry")}</button></p>:
      (!value||masked)&&<p role="status">{t("Checking assignment…")}</p>}
    <section className="frDesk" hidden={masked||!value} inert={masked||!value}>
    {job&&compare&&!masked&&<WorkspacePanel job={job}/>}
    {job&&compare&&<div className="frLine frTop">
      <SectionTitle area="findings">{t("Findings")}</SectionTitle><span>{job.client_name} / {job.reference} · {job.name}</span>
      <button onClick={()=>go(query,{replace:true,state:{refresh:true}})} aria-label={t("Refresh findings")}><RefreshCw/></button>
    </div>}
    {(compare||opened)&&<Compare active={!!value&&compare} path={"engagements/"+caseId}
      period={period} change={change} batches={value?.batches??[]}/>}
    {value&&!compare&&<List masked={masked} analyst={analyst} positions={positions.current} scope={scope}
      data={value} change={change} reload={reload}/>}
    </section>
  </>;
}

type ListProps={masked:boolean;positions:Positions;analyst:boolean;scope:Reference;data:Awaited<ReturnType<typeof context>>;change:Change;reload:()=>void};
function List({masked,positions,scope,data,change,reload,analyst}:ListProps){
  const t=useText();
  const [query,go]=useSearchParams();
  const {job,path,batches}=data;
  const params=new URLSearchParams([...query].filter(([name])=>filters.includes(name)));
  const suffix=params.size?"?"+params:"";
  const order=encodeOrder(ordering(query))||"priority";
  const {value,failed}=useResult(JSON.stringify([suffix,order]),signal=>register(path,scope.period,suffix,order,signal));
  const counts=useTotals(path+"/summary"+suffix,scope.period,value?.counts);
  const evidence="/files?"+new URLSearchParams({case:scope.caseId,period:scope.period});
  return <Register evidence={evidence} analyst={analyst} workspace={masked?undefined:job} rows={value?.rows??[]} counts={counts} ready={!!value} failed={failed}
    positions={positions} change={change}
    tools={<><small>{job.client_name} / {job.reference}</small>
      <button onClick={()=>go(query,{replace:true,state:{refresh:true}})} aria-label={t("Refresh findings")}><RefreshCw/></button>
      {analyst&&<button data-compare onClick={()=>change({view:"compare"})}><GitCompare/>{t("Compare batches")}</button>}</>}
    status={<>{counts&&counts!==value?.counts&&<small>{t("Live totals · Refresh to update list")}</small>}
      <Link to={evidence}>{!counts?t("Checking evidence…"):counts.rows===null?t("Awaiting readings"):
        counts.partial?t("Partial evidence"):t("Applied evidence")}</Link></>}
    detail={(target,saved)=><Details saved={saved} analyst={analyst} reload={reload} active={target}
      key={target.id} id={target.id} batches={batches} scope={scope} change={change}/>}/>;
}
