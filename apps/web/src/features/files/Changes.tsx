import {useMemo,useState} from "react";
import type {Difference} from "../../../../../docs/api/contracts";

const format=(n:number)=>n.toLocaleString("en-US");
const kind=(d:Difference)=>d.before===null?"added":d.after===null?"removed":"changed";
type Group={key:string;title:string;changes:Difference[]};
const pageSize=20;

// The comparison is positional within one receipt. Never merge separate hosts
// that happen to share an address, or interpret missing fields as resolved risks.
function indexChanges(rows:Difference[]){
  const groups=new Map<string,Group>();
  const totals={added:0,changed:0,removed:0};
  for(const row of rows){
    const key=row.locator.split("/ports/port[",1)[0];
    let group=groups.get(key);
    if(!group){
      group={key,title:key.replace(/^\/nmaprun\/host\[(\d+)\]$/,"Host $1"),changes:[]};
      groups.set(key,group);
    }
    if(row.locator===key&&["address","matched-at"].includes(row.field)){
      group.title=row.after??row.before??group.title;
    }
    group.changes.push(row);
    totals[kind(row)]++;
  }
  return {groups:[...groups.values()],totals};
}

function Details({group}:{group:Group}){
  const [open,setOpen]=useState(false);
  const [page,move]=useState(0);
  const offset=page*pageSize;
  return <details data-change-group="" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><bdi>{group.title}</bdi> <small>{format(group.changes.length)} fields</small></summary>
    {open&&<>
      {group.changes.length>pageSize&&<Pager page={page} move={move} count={group.changes.length}/>}
      {group.changes.slice(offset,offset+pageSize).map((d,i)=><div key={i} className="readDiff">
        <span><strong>{d.field}</strong> · {kind(d)}<small>{d.locator}</small></span>
        <span><small>Current</small><bdi>{d.before??"—"}</bdi></span>
        <span><small>Candidate</small><bdi>{d.after??"—"}</bdi></span>
      </div>)}
    </>}
  </details>;
}

function Pager({page,move,count}:{page:number;move:(page:number)=>void;count:number}){
  return <div className="fileBar">
    <button disabled={!page} onClick={()=>move(page-1)}>Previous</button>
    <small>{page*pageSize+1}–{Math.min(count,(page+1)*pageSize)} of {format(count)}</small>
    <button disabled={(page+1)*pageSize>=count} onClick={()=>move(page+1)}>Next</button>
  </div>;
}

export function Changes({rows}:{rows:Difference[]}){
  const {groups,totals}=useMemo(()=>indexChanges(rows),[rows]);
  const [filter,select]=useState("all"),[query,search]=useState(""),[page,move]=useState(0);
  const term=query.trim().toLowerCase();
  const matches=useMemo(()=>{
    if(!term&&filter==="all")return groups;
    const hit=(value:string|null)=>value?.toLowerCase().includes(term);
    return groups.flatMap(group=>{
      const whole=!term||hit(group.key)||hit(group.title);
      const changes=group.changes.filter(d=>(filter==="all"||filter===kind(d))&&
        (whole||hit(d.locator)||hit(d.field)||hit(d.before)||hit(d.after)));
      return changes.length?[{...group,changes}]:[];
    });
  },[groups,term,filter]);
  return <div className="changeList">
    <div className="changeTools">
      <input type="search" data-change-search="" aria-label="Search changes" placeholder="Search host, path, field or value"
        value={query} onChange={e=>{search(e.target.value);move(0);}}/>
      <select data-change-kind="" aria-label="Field change type" value={filter} onChange={e=>{select(e.target.value);move(0);}}>
        <option value="all">All changes</option>
        <option value="added">Added</option><option value="changed">Changed</option><option value="removed">Removed</option>
      </select>
    </div>
    <div className="fileBar"><small>Total · {format(totals.added)} added · {format(totals.changed)} changed · {format(totals.removed)} removed</small>
      <small role="status">{matches.length} of {groups.length} records</small></div>
    {matches.length>pageSize&&<Pager page={page} move={move} count={matches.length}/>}
    {!matches.length&&<p>No matches. Clear the search or choose All changes.</p>}
    {matches.slice(page*pageSize,(page+1)*pageSize).map(g=>
      <Details group={g} key={JSON.stringify([filter,term,g.key])}/>)}
  </div>;
}
