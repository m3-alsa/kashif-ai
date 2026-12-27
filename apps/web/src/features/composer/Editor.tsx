import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {useBlocker,useLocation,useNavigate} from "react-router";
import {ArrowDown,ArrowUp,CheckCircle2,CircleAlert,Copy,FileCode2,FileJson2,Save,Trash2} from "lucide-react";
import type {TaskInput,Row,DraftSaved,Preflight} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {sources,readerSources,isSource,type Source} from "../readers/library";
import {SampleLink} from "../readers/Kit";
import {TestBatch} from "./TestBatch";
import {PrepareCopies} from "./PrepareCopies";
import {samples} from "./data";
import {Confirmation} from "./Confirmation";
import {draft,policies,inputMode,problem,published,type Mode,type CaseData} from "./data";
import {Deposit} from "../files/Deposit";
import type {DepositDialog} from "./EvidenceInput";
import {RowPanel} from "./RowPanel";
import {Launcher} from "../monitor/Launcher";

type Props={data:CaseData;editable:boolean;base:string;denied:()=>void};
export function Editor({data:initial,editable,base,denied}:Props){
  const t=useText();
  const [pins,setPins]=useState(initial.pins),[files,setFiles]=useState(initial.files);
  const data={...initial,pins,files};
  const [value,set]=useState(()=>draft(data.task));
  const {rows,dependencies}=value;
  const [mode,choose]=useState<Mode>(()=>rows.map(inputMode).find(Boolean)??"evidence");
  const linked=rows.find(r=>inputMode(r)===mode);
  const conflict=rows.find(r=>inputMode(r)&&inputMode(r)!==mode);
  const [deposit,show]=useState<DepositDialog>();
  const [loading,fetching]=useState(false);
  const loaded=useRef(new Set(initial.task?.rows.map(r=>r.source)));
  const location=useLocation();
  const [active,select]=useState(rows.find(r=>r.row_id===location.state?.active)?.row_id??rows[0]?.row_id);
  const [dirty,mark]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState<string|{path?:string}>("");
  const [pending,preserve]=useState("");
  const [saved,complete]=useState<DraftSaved>();
  const go=useNavigate();
  const dialog=useRef<HTMLDialogElement>(null);
  const [preparing,prepare]=useState(false);
  const [copyTick,refreshCopies]=useState(0);
  const originals=[...new Set(rows.filter(r=>inputMode(r)==="evidence").map(r=>r.inputs![0].receipt_id))];
  const guard=useBlocker(dirty||busy||!!pending||!!deposit||preparing);
  const current=rows.find(r=>r.row_id===active);
  const missing=rows.filter(r=>problem(r,data.pins)).length;
  const [checking,lock]=useState(false);
  const [plan,review]=useState<Preflight>();
  const locked=!editable||preparing||busy||!!pending||checking||loading;
  const demo=mode==="training";
  useEffect(()=>{
    if((deposit||preparing)&&guard.state==="blocked"){guard.reset();return;}
    if(guard.state==="blocked")dialog.current?.showModal();else dialog.current?.close();
  },[guard,deposit,preparing]);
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
    set({...value,...patch});mark(true);fail("");review(undefined);
  }
  async function addSource(source:Source,original?:Row,replace?:Row){
    if(locked)return;
    let choices=pins;
    if(!loaded.current.has(source)){
      fetching(true);
      try{
        choices=[...pins,...await published(data.readers,new Set([source]))];
        loaded.current.add(source);setPins(choices);
      }catch{
        fail("Could not load published revisions. Choose the source again to retry.");return;
      }finally{fetching(false);}
    }
    const available=choices.filter(p=>p.available&&p.reader.source===source);
    const row:Row={row_id:crypto.randomUUID(),source,inputs:[],
      profile_version_id:original?original.profile_version_id:available.length===1?available[0].profile.id:undefined,
      overrides:original?.overrides?.map(option=>({...option}))??[]};
    if(replace){
      change({rows:rows.map(r=>r===replace?{...row,row_id:r.row_id}:r)});return;
    }
    change({rows:[...rows,row]});select(row.row_id);
  }
  const testSources=[...new Set(rows.map(r=>r.source).filter(isSource))];
  async function train(){
    if(locked||originals.length||rows.length>50)return;
    const targets:Row[]=rows.length?rows:["nmap","nuclei"].map(source=>({row_id:crypto.randomUUID(),source,overrides:[]}));
    const needed=new Set(targets.map(r=>r.source).filter((s):s is string=>!!s&&!loaded.current.has(s)));
    fetching(true);
    try{
      const choices=[...pins,...await published(data.readers,needed)];
      setPins(choices);needed.forEach(s=>loaded.current.add(s));
      const next=targets.map(row=>{
        const source=row.source as Source;
        if(source!=="nmap"&&source!=="nuclei")return row;
        const available=choices.filter(p=>p.available&&p.reader.source===source);
        return {...row,profile_version_id:row.profile_version_id??(available.length===1?available[0].profile.id:undefined),
          inputs:[{role:"primary" as const,receipt_id:samples[source].id}]};
      });
      choose("training");
      change({name:value.name.trim()?value.name:t("Office training"),rows:next});
      select((next.find(r=>problem(r,choices))??next[0]).row_id);
    }catch{fail("Could not load the sample readers. Check File readers and retry.");}
    finally{fetching(false);}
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
    if(preparing||busy||checking||loading||conflict||(demo&&!linked)||!editable||!dirty||!value.name.trim())return;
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
            {path:error.problem.issues[0]?.path}:explain(error));
          return;
        }
      }
      preserve(key);fail("Save outcome unknown. Retry this same request to check the saved draft.");
    }finally{wait(false);}
  }
  return <><form data-composer onSubmit={e=>{e.preventDefault();void save();}}>
    <div className="cFields box">
      <label>{t("Task name")}<input required name="task-name" disabled={locked} maxLength={240} placeholder={t("Name the review")}
        value={value.name} onChange={e=>change({name:e.target.value})}/></label>
      <label>{t("On failure")}<select name="policy" disabled={locked} value={value.policy}
        onChange={e=>change({policy:e.target.value as TaskInput["policy"]})}>
        {Object.entries(policies).map(([key,title])=><option key={key} value={key}>{t(title)}</option>)}</select></label>
      <div className="cActions">
        <small aria-live="polite">{busy?t("Saving…"):dirty?t("Unsaved edits"):data.task?t("Saved · v")+data.task.version:t("New draft")}</small>
        {editable&&<button className="primary" data-save-task type="submit" disabled={preparing||checking||busy||loading||!!conflict||(demo&&!linked)||!dirty||!value.name.trim()}>
          <Save/>{pending?t("Retry save"):t("Save draft")}</button>}
      </div>
    </div>
    <div className="cMode box" data-mode={mode}>
      <label>{t("Input mode")}<select name="input-mode" disabled={locked||!!linked||!!conflict} value={mode}
        onChange={e=>{review(undefined);choose(e.target.value as Mode);}}>
        <option value="evidence">{t("Upload or use saved results")}</option><option value="training" disabled={rows.some(r=>r.source&&!(r.source in samples))}>{t("Training")}</option>
      </select></label>
      <div className="kitTools">
        {editable&&!originals.length&&rows.length<=50&&(!rows.length||rows.some(r=>!r.inputs?.length))&&
          <button type="button" data-quick-training disabled={locked||rows.some(r=>r.source&&!(r.source in samples))} onClick={train}>{t("Use training samples")}</button>}
        {demo&&editable&&linked&&<button type="button" disabled={locked} onClick={()=>{
          choose("evidence");change({rows:rows.map(row=>({...row,inputs:[]}))});
        }}>{t("Clear training samples")}</button>}
        {!demo&&editable&&testSources.length>0&&rows.every(r=>r.source&&!r.inputs?.length&&pins.some(p=>p.available&&p.profile.id===r.profile_version_id))&&
          <TestBatch key={testSources.join(",")} job={data.job} sources={testSources} locked={locked} lock={prepare} denied={denied}
            attach={receipts=>{
              setFiles(prev=>[...receipts,...prev]);
              change({name:value.name.trim()?value.name:t("Office file review"),rows:rows.map(row=>({...row,
                inputs:[{role:"primary",receipt_id:receipts[testSources.indexOf(row.source as Source)].id}]}))});
            }}/>}
        {!demo&&<><span>{t("Examples")}</span><SampleLink source="nmap"/><SampleLink source="nuclei"/><SampleLink source="csv"/></>}
        {!!originals.length&&editable&&<PrepareCopies key={originals.join(",")} ids={originals} period={data.job.period_id}
          locked={locked} lock={prepare} denied={denied} refresh={()=>{review(undefined);refreshCopies(n=>n+1);}}/>}
        <small>{demo?t("Save draft → Run sample. Training does not create findings."):
          originals.length?t("Link each file → Prepare linked copies → Save draft → Review task."):
          rows.length?t("Choose Upload in the operation. Link test files stores examples in this engagement."):t("Add Nmap for an XML report or Nuclei for JSONL, then choose Upload. Sample downloads are optional.")}
          {editable&&linked&&!demo&&" "+t("Clear inputs to switch modes.")}</small>
      </div>
    </div>
    {conflict&&<p role="alert">{t("Operation #")}{rows.indexOf(conflict)+1} {t("mixes training and saved evidence. Remove or replace its input before saving.")}</p>}
    {loading&&<small role="status">{t("Loading published revisions…")}</small>}
    {error&&<p role="alert">{typeof error==="string"?t(error):<>{t("Check")} <bdi>{error.path??t("the task")}</bdi>. {t("A pinned revision may have changed.")}</>}</p>}
    {editable&&data.task&&!dirty&&!conflict&&!demo&&<Confirmation data={data} busy={preparing||checking||loading}
      lock={lock} select={select} denied={denied} plan={plan} review={review}/>}
    {editable&&data.task&&!conflict&&demo&&<Launcher task={data.task} period={data.job.period_id} caseId={data.job.id}
      blocked={dirty||locked?"Save changes first":!rows.length||missing?"Link each sample and reader first":
        rows.length>50?"Sample runs support up to 50 operations":""}/>}
    <div className="cLayout">
      <section className="box cList">
        <div className="cBar"><h2>{t("Operations ·")} {rows.length}</h2><small aria-live="polite">
          {missing?missing+(missing===1?t(" needs review"):t(" need review")):rows.length?t("All inputs linked"):t("No inputs")}</small></div>
        {!!rows.length&&<progress className="k-progress" max={rows.length} value={rows.length-missing} aria-label={t("Linked inputs")}/>}
        {editable&&<div className="cAdd">{readerSources.filter(s=>!demo||s in samples).map(source=>
          <button type="button" data-add={source} key={source} onClick={()=>addSource(source)} disabled={locked||rows.length>=500}>
            {source==="nmap"?<FileCode2/>:<FileJson2/>} + {t(sources[source].name)} <small>{sources[source].format}</small>
          </button>)}</div>}
        {!rows.length&&<p>{t("Add an operation for each")} {demo?t("training sample"):t("saved file")} {t("you want to review.")}</p>}
        {rows.map((r,i)=>{
          const pin=data.pins.find(p=>p.profile.id===r.profile_version_id);
          const issue=inputMode(r)&&inputMode(r)!==mode?"Mixed input · replace or remove":problem(r,data.pins);
          const parents=dependencies.filter(e=>e.consumer===r.row_id).map(e=>rows.findIndex(o=>o.row_id===e.provider)+1);
          return <div key={r.row_id} className={"cRow"+(r.row_id===active?" chosen":"")} data-row={r.row_id} data-review={!!issue}>
            <button className="cPick" type="button" aria-pressed={active===r.row_id} onClick={()=>select(r.row_id)}>
              <span className="cIndex">{String(i+1).padStart(2,"0")}</span>
              <span><strong>{r.source?t(sources[r.source as Source].name):t("Select source")} {pin&&t("· r")+pin.profile.revision}</strong>
                <small className={issue?"cWarn":""}>{issue?<CircleAlert/>:<CheckCircle2/>} {t(issue||(demo?"Training sample linked":"Receipt linked"))}
                  {!!r.overrides?.length&&" · "+r.overrides.length+" "+t("changed")}</small>
                {!!parents.length&&<small>{t("After")} {parents.map(n=>"#"+n).join(", ")}</small>}</span>
            </button>
            {editable&&<div className="cTools">
              <button type="button" aria-label={t("Move up")+" "+(i+1)} disabled={locked||i===0} onClick={()=>move(i,-1)}><ArrowUp/></button>
              <button type="button" aria-label={t("Move down")+" "+(i+1)} disabled={locked||i===rows.length-1} onClick={()=>move(i,1)}><ArrowDown/></button>
              <button type="button" title={t("Copy reading options without the input or links")} aria-label={t("Duplicate")+" "+(i+1)} disabled={locked||!r.source||pin?.available===false||rows.length>=500}
                onClick={()=>addSource(r.source as Source,r)}><Copy/></button>
              <button type="button" title={t("Remove operation and its links")} aria-label={t("Remove")+" "+(i+1)} disabled={locked} onClick={()=>remove(r.row_id)}><Trash2/></button>
            </div>}
          </div>;
        })}
      </section>
      {current?<RowPanel key={current.row_id+":"+copyTick} data={data} row={current} value={value} change={change} locked={locked}
        blocker={plan?.issues.find(issue=>issue.row_id===current.row_id)?.message}
        mode={mode} show={show} denied={denied} switchSource={source=>addSource(source,undefined,current)}
        remember={file=>setFiles(prev=>[file,...prev.filter(f=>f.id!==file.id)])}/>:
        <section className="box cEmpty"><FileCode2/><h2>{t("Operation settings")}</h2>
          <p>{t("Select a row to review its reader revision, input and dependencies.")}</p></section>}
    </div>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();guard.reset?.();}}>
      <h2>{pending?t("Leave with save unconfirmed?"):t("Leave this draft?")}</h2><p>{t("Local edits will be lost.")}</p>
      <div className="cBar"><button type="button" data-keep onClick={()=>guard.reset?.()}>{t("Keep editing")}</button>
        <button type="button" disabled={busy} onClick={()=>guard.proceed?.()}>{t("Leave")}</button></div>
    </dialog>
  </form>
  {deposit&&<Deposit {...deposit} embedded engagement={data.job.id} period={data.job.period_id}
    close={()=>show(undefined)} saved={(result,details)=>{show(undefined);deposit.saved(result,details);}}/>}
  </>;
}
