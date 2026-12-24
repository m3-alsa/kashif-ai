import {ArrowUpRight,Clock3,ExternalLink,X} from "lucide-react";
import type {Summary} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {useResult} from "../findings/data";
import {FollowLink} from "./FollowLink";
import {readingLink} from "./navigation";
import {title} from "../monitor/data";
import {useJob} from "../live/channel";
import {encode,fixture,makePin,source,tabs,tag,values,when,type Board,type Item,type Pin} from "./data";

export function destination(b:Board,row:Item){
  return (row.state==="draft"?"/composer":"/monitor")+"?case="+b.id+"&period="+b.period_id+"&task="+row.task_id+
    (row.state==="draft"?"":"&operation="+row.id);
}

type Props={board:Board;row:Item;pin:Pin;index:number;change:(next?:Pin)=>void;outside:boolean};
export function Panel({board,row,pin,index,change,outside}:Props){
  const a=row.attempts.find(item=>item.id===pin.attempt_id);
  const reading=readingLink(board,row,pin.attempt_id);
  const gap=useJob(a?.job_id??undefined,board.period_id);
  const tab=pin.tab;
  const cells=values(row);
  const href="/workspace?case="+board.id+"&period="+board.period_id+"&task="+row.task_id+"&only=1&panes="+encode(pin);
  const status=a?.outcome==="running"&&row.state==="paused"?"paused":a?.outcome;
  return <article className="wPanel" data-slot={index} data-window={row.id}>
    <div className="wLine">
      <b className="wLetter">{index?"B":"A"}</b>
      <div className="wGrow"><h2>{source(row)} <small>{tag(row)}</small></h2>
        <small>{row.id.slice(0,8)} · {row.state==="draft"?"Draft":row.sample?"Training run":"Saved evidence"}{outside?" · Outside filter":""}</small></div>
      <a className="button" target="_blank" rel="noopener" href={href} aria-label={"Open separately "+tag(row)}><ExternalLink/></a>
      <button onClick={()=>change()} aria-label={"Unpin "+tag(row)}><X/></button>
    </div>
    <div className="wLine wAttempt">
      <select aria-label={"Attempt "+tag(row)} disabled={!row.attempts.length} value={pin.attempt_id??""}
        onChange={e=>{const next=row.attempts.find(x=>x.id===e.target.value);change(makePin(board,row,tab==="outputs"&&!next?.output_id?"status":tab,next));}}>
        {!a&&<option value="">{row.attempts.length?"Select attempt":"No attempts yet"}</option>}
        {row.attempts.map((x,i)=><option key={x.id} value={x.id}>Attempt {x.number} · {x.id.slice(0,8)}{i===0?" · Latest":""}</option>)}
      </select>
      <small>{a?when(a.started):"Not started"}</small>
    </div>
    <div className="wTabs">{tabs.map(t=><button key={t} aria-pressed={tab===t} data-tab={t}
      disabled={t==="outputs"&&!a?.output_id} onClick={()=>change(makePin(board,row,t,a))}>{title(t)}</button>)}</div>
    {gap&&<p role="status">History gap · Current snapshot restored.</p>}
    <div className="wBody">
      {tab==="status"&&<><dl><dt>Operation</dt><dd>{cells.state}</dd><dt>Selected attempt</dt><dd>{status?title(status):"Not started"}</dd>
        <dt>Profile</dt><dd>{row.profile?"v"+row.profile:"Unknown"} · {row.release??"Unknown reader"}</dd>
        <dt>Operation progress</dt><dd>{row.total&&row.done!==null?row.done+" / "+row.total+(row.sample?" blocks":" files"):"Not measured"}</dd>
        <dt>Last event</dt><dd>{when(a?.updated)}</dd>
        <dt>Attempt reason</dt><dd>{a?.reason?title(a.reason):"—"}</dd>
        <dt>Next step</dt><dd>{cells.next}</dd></dl></>}
      {tab==="timeline"&&(a?<ol>{[[a.started,"Attempt started"],[a.updated,"Last job event"],[a.ended,status&&title(status)]].map(([at,label],i)=>
        at&&<li key={i}><Clock3/>{label}<time dateTime={at}>{when(at)}</time></li>)}</ol>:<p>No attempts recorded.</p>)}
      {tab==="outputs"&&a&&row.sample&&<><b>Sample output · {title(fixture(a).state)}</b>
        <code>{a.output_id}</code><p>Simulated D06 record. No file or evidence receipt.</p></>}
      {tab==="outputs"&&a&&!row.sample&&row.file&&<>
        <b>{row.file.name} · Receipt #{row.file.number}</b>
        {a.outputs.map(o=><div key={o.id}><p>{title(o.role)} · {title(o.state)} {o.reason&&title(o.reason)}</p>
          <code>{o.id}</code></div>)}
        <dl><dt>Observed</dt><dd>{when(row.file.observed)}</dd><dt>Received</dt><dd>{when(row.file.received)}</dd>
          <dt>Processed</dt><dd>{when(a.ended)}</dd><dt>Coverage</dt><dd>{title(row.file.coverage)}</dd></dl>
      </>}
      {reading&&a&&<div className="wReading">
        <FollowLink id={"read-panel-"+a.id} data-open-reading to={reading}>Inspect reading <ArrowUpRight/></FollowLink>
        <small>{a.outcome==="partial"?"Partial coverage. Check the gaps and any recorded decision.":"Processing and applying a reading are separate decisions."}</small>
      </div>}
      {tab==="findings"&&!row.sample&&<OperationFindings board={board} row={row} attempt={a?.id}/>}
      {tab==="findings"&&row.sample&&<><b>Training preview</b>
        <p>{a?cells.host+" / "+cells.service+" · Simulated context":"No attempt to inspect."}</p>
        <p>Training data is excluded from engagement totals.</p></>}
    </div>
    <div className="wLine wFoot"><small>{row.task_name}</small><FollowLink id={"task-panel-"+row.id+"-"+index} to={destination(board,row)}>
      {row.state==="draft"?"Open draft":"Task monitor"} <ArrowUpRight/></FollowLink></div>
  </article>;
}

/** A failed attempt with no applied reading must never appear as a clean zero. */
function OperationFindings({board,row,attempt}:{board:Board;row:Item;attempt?:string}){
  const scope=new URLSearchParams({case:board.id,period:board.period_id,operation_id:row.id});
  if(attempt)scope.set("attempt_id",attempt);
  const args=new URLSearchParams({operation_id:row.id});
  if(attempt)args.set("attempt_id",attempt);
  const {value,failed}=useResult(scope.toString()+row.state,()=>
    api<Summary>("engagements/"+board.id+"/summary?"+args,{period:board.period_id}));
  const all=new URLSearchParams(scope);
  all.delete("attempt_id");
  return <div className="wReading">
    {failed?<p role="alert">Totals unavailable.</p>:!value?<p>Checking evidence…</p>:
      value.rows===null?<p>No applied reading. Totals are unknown.</p>:
      <p>{value.rows} records · {value.unique_findings} findings · {value.confirmed} confirmed
        {value.partial?" · Partial evidence":""}</p>}
    {attempt&&<FollowLink id={"find-attempt-"+attempt} to={"/findings?"+scope}>Attempt findings <ArrowUpRight/></FollowLink>}
    <FollowLink id={"find-operation-"+row.id} to={"/findings?"+all}>All operation findings <ArrowUpRight/></FollowLink>
  </div>;
}
