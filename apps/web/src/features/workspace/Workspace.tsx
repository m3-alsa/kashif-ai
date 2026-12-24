import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowLeft,Columns3,FlaskConical,Moon,Save,Search,Sun} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {decode,encode,group,labels,makePin,preferences,tag,values,type Board,type Item,type Layout,type Pin} from "./data";
import {Panel} from "./Panel";
import {Columns} from "./Columns";
import {Grid} from "./Grid";
import "./workspace.css";

const metrics=[["all","Operations"],["active","In progress"],["waiting","Waiting / paused"],
  ["done","Completed"],["gap","Needs review"],["draft","Drafts"]];
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function Workspace({session}:{session:Session}){
  const [params]=useSearchParams();
  const id=params.get("case")??"",period=params.get("period")??"";
  return <Gate key={id+":"+period} id={id} period={period} session={session}/>;
}

// A hidden page, offline transition or history restoration invalidates pending responses.
// The outer console rechecks the session separately from this engagement period.
function Gate({id,period,session}:{id:string;period:string;session:Session}){
  const [board,set]=useState<Board>();
  const [layout,edit]=useState<Layout>();
  const [error,fail]=useState("");
  const [cycle,retry]=useState(0);
  const [blocked,block]=useState(true);
  useEffect(()=>{
    let serial=0,timer:number,checking=false;
    async function refresh(reset=false){
      // A live invalidation may arrive before the first preferences response.
      // Never supersede a mandatory access check with a background read.
      if(checking&&!reset)return;
      if(reset)checking=true;
      const call=++serial;
      clearTimeout(timer);
      if(reset)block(true);
      if(document.hidden)return;
      try{
        if(!uuid.test(id)||!uuid.test(period)||!navigator.onLine)throw Error();
        const initial=reset?await preferences():undefined;
        if(serial!==call)return;
        const b=await api<Board>("engagements/"+id+"/workspace",{period});
        if(serial!==call)return;
        if(b.id!==id||b.period_id!==period)throw Error();
        checking=false;
        if(initial)edit(prev=>prev??initial);
        set(b);block(false);fail("");
        timer=window.setTimeout(()=>void refresh(),3000);
      }catch(e){
        if(serial!==call)return;
        set(undefined);edit(undefined);block(true);
        fail(e instanceof Fault?"Workspace unavailable. Check your assignment.":"Could not verify workspace access.");
      }
    }
    const guard=()=>void refresh(true);
    let delayed:number;
    const update=()=>{clearTimeout(delayed);delayed=window.setTimeout(()=>void refresh(),90);};
    window.addEventListener("live-operations",update);
    const events=["offline","online","pageshow","popstate","live-revoked"];
    events.forEach(name=>window.addEventListener(name,guard));
    document.addEventListener("visibilitychange",guard);
    guard();
    return ()=>{++serial;clearTimeout(timer);clearTimeout(delayed);
      window.removeEventListener("live-operations",update);
      events.forEach(name=>window.removeEventListener(name,guard));
      document.removeEventListener("visibilitychange",guard);};
  },[id,period,cycle]);
  if(error)return <div className="box"><p role="alert">{error}</p>
    <button onClick={()=>{fail("");retry(c=>c+1);}}>Retry</button> <Link to="/engagements">Engagements</Link></div>;
  if(blocked||!board||!layout)return <p role="status">Verifying workspace access…</p>;
  return <Desk board={board} layout={layout} edit={edit} session={session} deny={()=>{set(undefined);edit(undefined);
    fail("Access changed. Check your assignment.");retry(c=>c+1);}}/>;
}

type Props={board:Board;layout:Layout;edit:(l:Layout)=>void;session:Session;deny:()=>void};
function Desk({board:b,layout,edit,session,deny}:Props){
  const [q,navigate]=useSearchParams();
  const [config,configure]=useState(false);
  const [saving,busy]=useState(false);
  const [saved,confirm]=useState(false);
  const [message,say]=useState("");
  const [replace,choose]=useState<Item>();
  const only=q.get("only")==="1",expanded=q.has("inspect");
  const solo=only||expanded;
  const dark=layout.theme==="dark",compact=layout.density==="compact";
  // Router transitions can lag rapid keystrokes. The input updates synchronously.
  // Gate remounts this view from the URL on history traversal.
  const [search,find]=useState(q.get("q")??"");
  const axis=q.get("axis")??"operation",filter=q.get("status")??"all",task=q.get("task")??"";
  const sort=q.get("sort")??"",desc=q.get("dir")==="down";
  // A task link must land in the matching ledger, even when both types coexist.
  const training=b.rows.find(r=>r.task_id===task)?.sample??(q.get("mode")==="training");
  const ledger=b.rows.filter(r=>r.sample===training);
  const available=ledger.filter(r=>!task||r.task_id===task);
  const tasks=new Map(ledger.map(r=>[r.task_id,"#"+r.task_number+" · "+r.task_name]));
  const matches=available.filter(r=>[...Object.values(values(r)),r.id,tag(r)].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const rows=matches.filter(r=>filter==="all"||filter===group(r));
  const initial=layout.pinned.filter(p=>p.engagement_id===b.id&&p.period_id===b.period_id&&
    available.some(r=>r.id===p.operation_id)).map(encode);
  const keys=q.has("panes")?(q.get("panes")||"").split(",").filter(Boolean).slice(0,2):initial;
  const pins=keys.map(key=>decode(b,key)).filter((p):p is Pin=>!!p&&ledger.some(r=>r.id===p.operation_id));
  const active=q.get("pane")==="1"&&pins.length===2?1:0;
  const change=(fields:Record<string,string>,replace=false)=>{
    const next=new URLSearchParams(q);
    for(const [k,v] of Object.entries(fields))if(v||k==="panes")next.set(k,v);else next.delete(k);
    // Filter changes remount the grid. Never move focus out of the search field.
    if(!("focus" in fields))next.delete("focus");
    if("q" in fields)find(fields.q);
    navigate(next,{replace,preventScrollReset:true});
    say("");confirm(false);
  };
  function update(next:Pin[],focus=""){
    if(next.length===2&&next[0].operation_id===next[1].operation_id&&next[0].attempt_id===next[1].attempt_id){
      say("Choose a different attempt for comparison.");return;
    }
    const pane=next.length===2&&focus&&next[1].operation_id===focus?"1":String(active);
    change({panes:next.map(encode).join(","),focus,only:only&&next.length?"1":"",
      inspect:expanded&&next.length>=pins.length?"1":"",pane:next.length===2?pane:""});
    choose(undefined);
  }
  function toggle(r:Item){
    const slot=pins.findIndex(p=>p.operation_id===r.id);
    if(slot>=0)update(pins.filter((_,i)=>i!==slot),r.id);
    else if(pins.length===2)choose(r);
    else update([...pins,makePin(b,r,"status",r.attempts[0])],r.id);
  }
  async function save(){
    busy(true);confirm(false);say("");
    const {version,...rest}=layout;
    try{
      const result=await api<Layout>("preferences",{method:"PUT",body:{...rest,pinned:pins},version,
        key:crypto.randomUUID(),period:session.period_id});
      edit(result);confirm(true);
    }catch(e){
      if(e instanceof Fault&&["forbidden","sign_in_required"].includes(e.problem.code))deny();
      else say(explain(e));
    }finally{busy(false);}
  }
  const customize=(v:Layout)=>{edit(v);confirm(false);};
  const mode=training?"training":"files";
  const clear=()=>change({status:"",q:"",task:"",mode});
  const axisColumns=training&&(axis==="host"||axis==="service")?[axis]:[];
  const columns=[...new Set(["operation",...axisColumns,...layout.columns])].filter(c=>training||!["host","service"].includes(c));
  const shown={...layout,columns,widths:columns.map(c=>layout.widths[layout.columns.indexOf(c)]??142)};
  const back="?case="+b.id+"&period="+b.period_id;
  return <section className={"wDesk "+layout.theme+(compact?" wCompact":"")}>
    <div className="wLine wCrumb">{expanded?<button onClick={()=>change({inspect:"",focus:pins[active]?.operation_id??""})}>
      <ArrowLeft/> Back to table</button>:<Link to={(only?"/workspace":"/composer")+back}>
      <ArrowLeft/>{only?"All operations":"Staged tasks"}</Link>}
      <span className="wGrow">{b.name}</span>{training&&<small><FlaskConical/> Training only</small>}</div>
    {!solo&&<>
      <div className="wLine wTitle"><h1 className="wGrow">Operations workspace</h1>
        <button onClick={()=>customize({...layout,theme:dark?"light":"dark"})} aria-label="Toggle theme">{dark?<Sun/>:<Moon/>}</button>
        <button aria-pressed={compact} onClick={()=>customize({...layout,density:compact?"comfortable":"compact"})}>Compact</button>
        <button data-configure onClick={()=>configure(true)}><Columns3/> Columns</button>
        <button data-save-layout className="primary" disabled={saving} onClick={save}><Save/>{saving?"Saving…":"Save layout"}</button>
      </div>
      <div className="wLine">
        {[["files","File processing"],["training","Training runs"]].map(([key,label])=>
          <button key={key} data-mode={key} aria-pressed={mode===key}
            onClick={()=>{if(mode!==key){choose(undefined);change({mode:key,task:"",q:"",status:"",axis:"",sort:"",dir:"",panes:"",pane:""});}}}>{label}</button>)}
        <small>{training?"Sample operations only. No files are processed.":"Saved files and drafts. Training runs are excluded."}</small>
      </div>
      <div className="wMetrics">{metrics.map(([key,label])=><button key={key} className={key}
        aria-pressed={key===filter} onClick={()=>change({status:key})}>
        <strong>{matches.filter(r=>key==="all"||group(r)===key).length}</strong>{label}</button>)}</div>
      <div className="wCard">
        <div className="wLine wTools">
          {training&&<div className="wTabs">{[["operation","Operations"],["host","Hosts*"],["service","Services*"]].map(([k,label])=>
            <button key={k} data-axis={k} aria-pressed={axis===k} onClick={()=>change({axis:k,sort:k,dir:""})}>{label}</button>)}</div>}
          <label className="wGrow wSearch"><Search/><input type="search" placeholder="Search operations, IDs or status" aria-label="Find operations"
            value={search} onChange={e=>change({q:e.target.value},true)}/></label>
          <select aria-label="Filter task" value={task} onChange={e=>change({task:e.target.value,mode})}>
            <option value="">All tasks</option>{[...tasks].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
          <button data-clear onClick={clear}>Clear</button>
        </div>
        {!ledger.length?<div className="wEmpty">{training?"No training runs yet.":"No file operations yet. Start a draft in Staged tasks."}</div>:
        <Grid key={JSON.stringify([mode,axis,sort,desc,filter,search,task])} board={b} rows={rows} layout={shown}
          pins={pins} toggle={toggle} sort={Object.hasOwn(labels,sort)?sort:""} desc={desc}
          order={c=>change({sort:c,dir:c===sort&&!desc?"down":""})} focus={q.get("focus")??""} clear={clear}/>}
        <div className="wLine wSummary"><small className="wGrow">{rows.length} of {ledger.length} operations · Auto refresh 3s</small>
          <small>{pins.length} / 2 pinned · {saved?<b data-saved>Layout saved</b>:"Save replaces your workspace pins"}</small></div>
      </div>
    </>}
    {message&&<p role="alert">{message}</p>}
    {keys.length!==pins.length&&<p role="status">A selected operation or attempt is unavailable.</p>}
    {replace&&<div className="wLine wPrompt">Where should {tag(replace)} open?
      {pins.map((p,i)=><button key={i} onClick={()=>update(pins.map((v,j)=>i===j?makePin(b,replace,"status",replace.attempts[0]):v),replace.id)}>
        Replace {i?"B":"A"}</button>)}<button onClick={()=>choose(undefined)}>Cancel</button></div>}
    {!only&&pins.length>0&&<div className={"wLine wSwitch"+(expanded?" open":"")}>
      {pins.map((p,i)=><button key={i} data-pane={i} aria-pressed={active===i}
        onClick={()=>change({pane:String(i)})}>{i?"B":"A"} · {tag(b.rows.find(r=>r.id===p.operation_id)!)}</button>)}
      {!expanded&&<button className="primary" data-expand onClick={()=>change({inspect:"1"})}>Expand details</button>}
    </div>}
    <div className={"wPanels"+(solo?" single":"")} data-active={active}>
      {pins.map((pin,i)=>{
        const row=b.rows.find(r=>r.id===pin.operation_id)!;
        return <Panel key={i} index={i} board={b} pin={pin} row={row} outside={!rows.includes(row)}
          change={next=>update(next?pins.map((p,j)=>i===j?next:p):pins.filter((_,j)=>i!==j),next?"":row.id)}/>;
      })}
      {pins.length<2&&!solo&&<div className="wEmpty">{pins.length?"Pin a second operation to compare attempts.":"Pin an operation to inspect its status, timeline and outputs."}</div>}
    </div>
    {config&&<Columns layout={layout} set={customize} close={()=>configure(false)}/>}
  </section>;
}
