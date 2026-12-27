import {useText} from "../../locale";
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
  const t=useText();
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
      <div className="wGrow"><h2>{t(source(row))} <small dir="ltr">{tag(row)}</small></h2>
        <small>{row.id.slice(0,8)} · {row.state==="draft"?t("Draft"):row.sample?t("Training run"):t("Saved evidence")}{outside?t("· Outside filter"):""}</small></div>
      <a className="button" target="_blank" rel="noopener" href={href} aria-label={t("Open separately ")+tag(row)}><ExternalLink/></a>
      <button onClick={()=>change()} aria-label={t("Unpin ")+tag(row)}><X/></button>
    </div>
    <div className="wLine wAttempt">
      <select aria-label={t("Attempt")+" "+tag(row)} disabled={!row.attempts.length} value={pin.attempt_id??""}
        onChange={e=>{const next=row.attempts.find(x=>x.id===e.target.value);change(makePin(board,row,tab==="outputs"&&!next?.output_id?"status":tab,next));}}>
        {!a&&<option value="">{row.attempts.length?t("Select attempt"):t("No attempts yet")}</option>}
        {row.attempts.map((x,i)=><option key={x.id} value={x.id}>{t("Attempt")} {x.number} · {x.id.slice(0,8)}{i===0?t("· Latest"):""}</option>)}
      </select>
      <small>{a?t(when(a.started)):t("Not started")}</small>
    </div>
    <div className="wTabs">{tabs.map(key=><button key={key} aria-pressed={tab===key} data-tab={key}
      disabled={key==="outputs"&&!a?.output_id} onClick={()=>change(makePin(board,row,key,a))}>{t(title(key))}</button>)}</div>
    {gap&&<p role="status">{t("History gap · Current snapshot restored.")}</p>}
    <div className="wBody">
      {tab==="status"&&<><dl><dt>{t("Operation")}</dt><dd>{t(String(cells.state))}</dd><dt>{t("Selected attempt")}</dt><dd>{status?t(title(status)):t("Not started")}</dd>
        <dt>{t("Profile")}</dt><dd>{row.profile?"v"+row.profile:t("Unknown")} · {row.release??t("Unknown reader")}</dd>
        <dt>{t("Operation progress")}</dt><dd>{row.total&&row.done!==null?<><progress className="k-progress" max={row.total} value={row.done} aria-label={t("Operation progress")}/>
          <bdi dir="ltr">{row.done} / {row.total}</bdi> {t(row.sample?"blocks":"files")}</>:t("Not measured")}</dd>
        <dt>{t("Last event")}</dt><dd>{t(when(a?.updated))}</dd>
        <dt>{t("Attempt reason")}</dt><dd>{a?.reason?<bdi>{a.reason}</bdi>:"—"}</dd>
        <dt>{t("Next step")}</dt><dd>{t(String(cells.next))}</dd></dl></>}
      {tab==="timeline"&&(a?<ol>{[[a.started,"Attempt started"],[a.updated,"Last job event"],[a.ended,status&&title(status)]].map(([at,label],i)=>
        at&&<li key={i}><Clock3/>{label&&t(label)}<time dateTime={at}>{t(when(at))}</time></li>)}</ol>:<p>{t("No attempts recorded.")}</p>)}
      {tab==="outputs"&&a&&row.sample&&<><b>{t("Sample output ·")} {t(title(fixture(a).state))}</b>
        <code>{a.output_id}</code><p>{t("Simulated D06 record. No file or evidence receipt.")}</p></>}
      {tab==="outputs"&&a&&!row.sample&&row.file&&<>
        <b>{row.file.name} {t("· Receipt #")}{row.file.number}</b>
        {a.outputs.map(o=><div key={o.id}><p>{t(title(o.role))} · {t(title(o.state))} {o.reason&&t(title(o.reason))}</p>
          <code>{o.id}</code></div>)}
        <dl><dt>{t("Observed")}</dt><dd>{t(when(row.file.observed))}</dd><dt>{t("Received")}</dt><dd>{t(when(row.file.received))}</dd>
          <dt>{t("Processed")}</dt><dd>{t(when(a.ended))}</dd><dt>{t("Coverage")}</dt><dd>{t(title(row.file.coverage))}</dd></dl>
      </>}
      {reading&&a&&<div className="wReading">
        <FollowLink id={"read-panel-"+a.id} data-open-reading to={reading}>{t("Inspect reading")} <ArrowUpRight/></FollowLink>
        <small>{a.outcome==="partial"?t("Partial coverage. Check the gaps and any recorded decision."):t("Processing and applying a reading are separate decisions.")}</small>
      </div>}
      {tab==="findings"&&!row.sample&&<OperationFindings board={board} row={row} attempt={a?.id}/>}
      {tab==="findings"&&row.sample&&<><b>{t("Training preview")}</b>
        <p>{a?cells.host+" / "+cells.service+t(" · Simulated context"):t("No attempt to inspect.")}</p>
        <p>{t("Training data is excluded from engagement totals.")}</p></>}
    </div>
    <div className="wLine wFoot"><small>{row.task_name}</small><FollowLink id={"task-panel-"+row.id+"-"+index} to={destination(board,row)}>
      {row.state==="draft"?t("Open draft"):t("Task monitor")} <ArrowUpRight/></FollowLink></div>
  </article>;
}

/** A failed attempt with no applied reading must never appear as a clean zero. */
function OperationFindings({board,row,attempt}:{board:Board;row:Item;attempt?:string}){
  const t=useText();
  const scope=new URLSearchParams({case:board.id,period:board.period_id,operation_id:row.id});
  if(attempt)scope.set("attempt_id",attempt);
  const args=new URLSearchParams({operation_id:row.id});
  if(attempt)args.set("attempt_id",attempt);
  const {value,failed}=useResult(scope.toString()+row.state,()=>
    api<Summary>("engagements/"+board.id+"/summary?"+args,{period:board.period_id}));
  const all=new URLSearchParams(scope);
  all.delete("attempt_id");
  return <div className="wReading">
    {failed?<p role="alert">{t("Totals unavailable.")}</p>:!value?<p>{t("Checking evidence…")}</p>:
      value.rows===null?<p>{t("No applied reading. Totals are unknown.")}</p>:
      <p>{value.rows} {t("records ·")} {value.unique_findings} {t("findings ·")} {value.confirmed} {t("confirmed")}
        {value.partial?t("· Partial evidence"):""}</p>}
    {attempt&&<FollowLink id={"find-attempt-"+attempt} to={"/findings?"+scope}>{t("Attempt findings")} <ArrowUpRight/></FollowLink>}
    <FollowLink id={"find-operation-"+row.id} to={"/findings?"+all}>{t("All operation findings")} <ArrowUpRight/></FollowLink>
  </div>;
}
