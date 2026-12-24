import {useEffect,useState} from "react";
import {ArrowDown,ArrowUp,ArrowUpDown,Pin,PinOff} from "lucide-react";
import {FollowLink} from "./FollowLink";
import {readingLink} from "./navigation";
import {group,labels,source,tag,values,when,type Board,type Item,type Layout,type Pin as WindowPin} from "./data";
import {destination} from "./Panel";

type Props={board:Board;rows:Item[];layout:Layout;pins:WindowPin[];toggle:(row:Item)=>void;
  sort:string;desc:boolean;order:(c:string)=>void;focus:string;clear:()=>void};
export function Grid({board,rows,layout,pins,toggle,sort,desc,order,focus,clear}:Props){
  const cells=new Map(rows.map(r=>[r.id,values(r)]));
  const sorted=[...rows].sort((l,r)=>{
    const a=cells.get(l.id)![sort],b=cells.get(r.id)![sort];
    if(a==null||b==null)return a==null?b==null?0:1:-1;
    return (desc?-1:1)*(typeof a==="number"&&typeof b==="number"?a-b:
      String(a).localeCompare(String(b),"en",{numeric:true}));
  });
  // A refresh may change a sort value. Keep visible rows still until the analyst reorders.
  const [held,hold]=useState(()=>sorted.map(r=>r.id));
  const rank=new Map(held.map((id,i)=>[id,i]));
  const display=[...sorted].sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
  const changed=sorted.some((r,i)=>display[i]!==r);
  useEffect(()=>{
    if(focus&&!history.state?.followLink)document.getElementById("w-"+focus)?.focus({preventScroll:true});
  },[focus]);
  const {columns,widths}=layout;
  if(!rows.length)return <div className="wEmpty">No operations match this view. <button onClick={clear}>Clear filters</button></div>;
  return <>
    {changed&&<button onClick={()=>hold(sorted.map(r=>r.id))}>Order changed · Apply new order</button>}
    <div className="wScroll" tabIndex={0} role="region" aria-label="Operations table">
      <table style={{width:widths.reduce((a,b)=>a+b,0)}}>
        <colgroup>{columns.map((c,i)=><col key={c} style={{width:widths[i]}}/>)}</colgroup>
        <thead><tr>{columns.map(c=>{
          const Icon=sort!==c?ArrowUpDown:desc?ArrowDown:ArrowUp;
          return <th key={c} aria-sort={sort!==c?"none":desc?"descending":"ascending"}>
            <button data-sort={c} onClick={()=>order(c)}>{labels[c]} <Icon/></button></th>;
        })}</tr></thead>
        <tbody>{display.map(r=>{
          const slot=pins.findIndex(p=>p.operation_id===r.id);
          const cell=cells.get(r.id)!;
          const last=r.attempts[0];
          const reading=readingLink(board,r,last?.id);
          const thisRow=slot>=0;
          return <tr data-operation={r.id} key={r.id} aria-selected={thisRow}>
            {columns.map(c=><td key={c}>
              {c==="operation"?<div className="wLine">
                <button className="wPin" id={"w-"+r.id} data-pin={r.position} onClick={()=>toggle(r)}
                  aria-pressed={thisRow} aria-label={(thisRow?"Unpin ":"Pin ")+tag(r)}>
                  {thisRow?<PinOff/>:<Pin/>}</button>
                <button className="wName" onClick={()=>toggle(r)}>{source(r)}<small>{tag(r)} · {r.id.slice(0,8)}</small></button>
                {thisRow&&<b className="wLetter">{slot?"B":"A"}</b>}
                <div className="wSource"><small>{r.sample?"Training":r.file?"Receipt #"+r.file.number+" · "+r.file.name:"Draft"}</small>
                  {reading&&<FollowLink id={"read-row-"+last.id} data-row-reading to={reading}>Inspect reading</FollowLink>}</div></div>:
              c==="state"?<span className={"wBadge "+group(r)}>{cell.state}</span>:
              c==="task"?<FollowLink id={"task-"+r.id} to={destination(board,r)}>#{r.task_number} · {r.task_name}</FollowLink>:
              c==="attempt"&&last?<FollowLink id={"attempt-"+last.id} to={"?"+new URLSearchParams({
                case:board.id,period:board.period_id,task:r.task_id,panes:r.id+".status."+last.id,inspect:"1"
              })}>Attempt {last.number}</FollowLink>:
              c==="progress"&&cell.progress!==null?<><small>{r.done} / {r.total} {r.sample?"blocks":"files"}</small>
                <progress value={Number(cell.progress)} max={1} aria-label={"Progress "+tag(r)}/></>:
              c==="updated"?when(r.attempts[0]?.updated):
              c==="next"?<FollowLink id={"next-"+r.id} to={destination(board,r)}>{cell.next}</FollowLink>:
              cell[c]??<small>{c==="reason"?"—":"Unknown"}</small>}
            </td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}
