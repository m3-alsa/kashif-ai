import {useEffect,useRef,useState} from "react";
import {useBlocker,useLocation,useNavigate} from "react-router";
import {ArrowDown,ArrowUp,CheckCircle2,CircleAlert,Copy,FileCode2,FileJson2,Save,Trash2} from "lucide-react";
import type {TaskInput,Row,DraftSaved} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {sources,type Source} from "../readers/library";
import {Confirmation} from "./Confirmation";
import {draft,policies,samples,problem,type CaseData} from "./data";
import {RowPanel} from "./RowPanel";
import {Launcher} from "../monitor/Launcher";

type Props={data:CaseData;editable:boolean;base:string;denied:()=>void};
export function Editor({data,editable,base,denied}:Props){
  const [value,set]=useState(()=>draft(data.task));
  const {rows,dependencies}=value;
  const location=useLocation();
  const [active,select]=useState(rows.find(r=>r.row_id===location.state?.active)?.row_id??rows[0]?.row_id);
  const [dirty,mark]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const [pending,preserve]=useState("");
  const [saved,complete]=useState<DraftSaved>();
  const go=useNavigate();
  const dialog=useRef<HTMLDialogElement>(null);
  const guard=useBlocker(dirty||busy||!!pending);
  const current=rows.find(r=>r.row_id===active);
  const missing=rows.filter(r=>problem(r,data.pins)).length;
  const [checking,lock]=useState(false);
  const locked=!editable||busy||!!pending||checking;
  const demo=rows.length>0&&rows.every(r=>r.source&&r.inputs?.[0]?.receipt_id===samples[r.source as Source].id);
  useEffect(()=>{
    if(guard.state==="blocked")dialog.current?.showModal();else dialog.current?.close();
  },[guard.state]);
  useEffect(()=>{
    if(!dirty&&!busy&&!pending)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy,pending]);
  useEffect(()=>{
    if(saved)go(base+"&task="+saved.id,{replace:true,state:{active}});
  },[saved,base,go,active]);

  function change(patch:Partial<TaskInput>){
    if(locked)return;
    set({...value,...patch});mark(true);fail("");
  }
  function append(source:Source,original?:Row){
    const available=data.pins.filter(p=>p.available&&p.reader.source===source);
    const row:Row={row_id:crypto.randomUUID(),source,inputs:[],
      profile_version_id:original?original.profile_version_id:available.length===1?available[0].profile.id:undefined,
      overrides:original?.overrides?.map(option=>({...option}))??[]};
    change({rows:[...rows,row]});select(row.row_id);
  }
  function move(index:number,delta:number){
    const next=rows.slice();
    next.splice(index+delta,0,...next.splice(index,1));
    change({rows:next});
  }
  function remove(id:string){
    const next=rows.filter(r=>r.row_id!==id);
    if(id===active)select(next[0]?.row_id);
    change({rows:next,dependencies:dependencies.filter(d=>d.consumer!==id&&d.provider!==id)});
  }
  async function save(){
    if(busy||!editable||!dirty||!value.name.trim())return;
    const key=pending||crypto.randomUUID();
    wait(true);fail("");
    try{
      const task=data.task;
      const reply=await api<DraftSaved>(task?"tasks/"+task.id:"engagements/"+data.job.id+"/tasks",
        {method:task?"PUT":"POST",body:value,key,period:data.job.period_id,version:task?.version});
      preserve("");mark(false);complete(reply);
    }catch(error){
      if(error instanceof Fault){
        const code=error.problem.code;
        if(["forbidden","not_found","sign_in_required"].includes(code))return denied();
        if(code!=="unavailable"&&code!=="pending"){
          preserve("");
          fail(error.problem.issues[0]?.path==="/dependencies"?"Remove the circular dependency.":code==="invalid"?
            "Check "+(error.problem.issues[0]?.path??"the task")+". A pinned revision may have changed.":explain(error));
          return;
        }
      }
      preserve(key);fail("Save outcome unknown. Retry this same request to check the saved draft.");
    }finally{wait(false);}
  }
  return <form data-composer onSubmit={e=>{e.preventDefault();void save();}}>
    <div className="cFields box">
      <label>Task name<input required name="task-name" disabled={locked} maxLength={240} placeholder="Name the review"
        value={value.name} onChange={e=>change({name:e.target.value})}/></label>
      <label>On failure<select name="policy" disabled={locked} value={value.policy}
        onChange={e=>change({policy:e.target.value as TaskInput["policy"]})}>
        {Object.entries(policies).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>
      <div className="cActions">
        <small aria-live="polite">{busy?"Saving…":dirty?"Unsaved edits":data.task?"Saved · v"+data.task.version:"New draft"}</small>
        {editable&&<button className="primary" data-save-task type="submit" disabled={checking||busy||!dirty||!value.name.trim()}>
          <Save/>{pending?"Retry save":"Save draft"}</button>}
      </div>
    </div>
    {error&&<p role="alert">{error}</p>}
    {editable&&data.task&&!dirty&&!demo&&<Confirmation data={data} busy={checking} lock={lock} select={select} denied={denied}/>}
    {editable&&data.task&&demo&&<Launcher task={data.task} period={data.job.period_id} caseId={data.job.id}
      blocked={dirty||locked?"Save changes first":!rows.length||missing?"Link each sample and reader first":
        rows.length>50?"Sample runs support up to 50 operations":""}/>}
    <div className="cLayout">
      <section className="box cList">
        <div className="cBar"><h2>Operations · {rows.length}</h2><small aria-live="polite">
          {missing?missing+(missing===1?" needs review":" need review"):rows.length?"All inputs linked":"No inputs"}</small></div>
        {editable&&<div className="cAdd">{(["nmap","nuclei"] as const).map(source=>
          <button type="button" data-add={source} key={source} onClick={()=>append(source)} disabled={locked||rows.length>=500}>
            {source==="nmap"?<FileCode2/>:<FileJson2/>} + {sources[source].name} <small>{sources[source].format}</small>
          </button>)}</div>}
        {!rows.length&&<p>Add an operation for each saved file you want to review.</p>}
        {rows.map((r,i)=>{
          const pin=data.pins.find(p=>p.profile.id===r.profile_version_id);
          const issue=problem(r,data.pins);
          const parents=dependencies.filter(e=>e.consumer===r.row_id).map(e=>rows.findIndex(o=>o.row_id===e.provider)+1);
          return <div key={r.row_id} className={"cRow"+(r.row_id===active?" chosen":"")} data-row={r.row_id}>
            <button className="cPick" type="button" aria-pressed={active===r.row_id} onClick={()=>select(r.row_id)}>
              <span className="cIndex">{String(i+1).padStart(2,"0")}</span>
              <span><strong>{r.source?sources[r.source as Source].name:"Select source"} {pin&&" · r"+pin.profile.revision}</strong>
                <small className={issue?"cWarn":""}>{issue?<CircleAlert/>:<CheckCircle2/>} {issue||(data.files.some(f=>f.id===r.inputs?.[0]?.receipt_id)?"Receipt linked":"Sample linked")}
                  {!!r.overrides?.length&&" · "+r.overrides.length+" changed"}</small>
                {!!parents.length&&<small>After {parents.map(n=>"#"+n).join(", ")}</small>}</span>
            </button>
            {editable&&<div className="cTools">
              <button type="button" aria-label={"Move up "+(i+1)} disabled={locked||i===0} onClick={()=>move(i,-1)}><ArrowUp/></button>
              <button type="button" aria-label={"Move down "+(i+1)} disabled={locked||i===rows.length-1} onClick={()=>move(i,1)}><ArrowDown/></button>
              <button type="button" title="Copy reading options without the input or links" aria-label={"Duplicate "+(i+1)} disabled={locked||!r.source||pin?.available===false||rows.length>=500}
                onClick={()=>append(r.source as Source,r)}><Copy/></button>
              <button type="button" title="Remove operation and its links" aria-label={"Remove "+(i+1)} disabled={locked} onClick={()=>remove(r.row_id)}><Trash2/></button>
            </div>}
          </div>;
        })}
      </section>
      {current?<RowPanel data={data} row={current} value={value} change={change} locked={locked} pins={data.pins}/>:
        <section className="box cEmpty"><FileCode2/><h2>Operation settings</h2>
          <p>Select a row to review its reader revision, input and dependencies.</p></section>}
    </div>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();guard.reset?.();}}>
      <h2>{pending?"Leave with save unconfirmed?":"Leave this draft?"}</h2><p>Local edits will be lost.</p>
      <div className="cBar"><button type="button" data-keep onClick={()=>guard.reset?.()}>Keep editing</button>
        <button type="button" disabled={busy} onClick={()=>guard.proceed?.()}>Leave</button></div>
    </dialog>
  </form>;
}
