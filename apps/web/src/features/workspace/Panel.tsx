import {ArrowUpRight,Clock3,ExternalLink,X} from "lucide-react";
import {Link} from "react-router";
import {title} from "../monitor/data";
import {useJob} from "../live/channel";
import {encode,fixture,makePin,source,tabs,tag,values,when,type Board,type Item,type Pin} from "./data";

export function destination(b:Board,row:Item){
  return (row.state==="draft"?"/composer":"/monitor")+"?case="+b.id+"&period="+b.period_id+"&task="+row.task_id;
}

type Props={board:Board;row:Item;pin:Pin;index:number;change:(next?:Pin)=>void;outside:boolean};
export function Panel({board,row,pin,index,change,outside}:Props){
  const a=row.attempts.find(item=>item.id===pin.attempt_id);
  const gap=useJob(a?.job_id??undefined,board.period_id);
  const tab=pin.tab;
  const cells=values(row);
  const href="/workspace?case="+board.id+"&period="+board.period_id+"&only=1&panes="+encode(pin);
  const status=a?.outcome==="running"&&row.state==="paused"?"paused":a?.outcome;
  return <article className="wPanel" data-slot={index} data-window={row.id}>
    <div className="wLine">
      <b className="wLetter">{index?"B":"A"}</b>
      <div className="wGrow"><h2>{source(row)} <small>{tag(row)}</small></h2>
        <small>{row.id.slice(0,8)} · {row.state==="draft"?"Draft":row.sample?"Synthetic run":"Saved evidence"}{outside?" · Outside filter":""}</small></div>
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
        <dt>Reason</dt><dd>{cells.reason??"—"}</dd></dl></>}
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
        {a.reading_id&&<Link data-open-reading to={"/files?case="+board.id+"&period="+board.period_id+
          "&batch="+row.file.batch_id+"&receipt="+row.file.id+"&reading="+a.reading_id}>Inspect reading <ArrowUpRight/></Link>}
      </>}
      {tab==="findings"&&<><b>Findings preview · D07</b>
        <p>{!row.sample?"Review the linked reading for observations.":a?cells.host+" / "+cells.service+" · Simulated context":"No attempt to inspect."}</p>
        <p>Verified findings are unavailable. This preview does not change engagement totals.</p></>}
    </div>
    <div className="wLine wFoot"><small>{row.task_name}</small><Link to={destination(board,row)}>
      {row.state==="draft"?"Open draft":"Task monitor"} <ArrowUpRight/></Link></div>
  </article>;
}
