import {useRef,useState} from "react";
import {useNavigate} from "react-router";
import {FlaskConical,Play} from "lucide-react";
import type {Task} from "../../../../../docs/api/contracts";
import {api,Fault,explain} from "../access/api";
import "./monitor.css";

const scenarios={
  normal:"Normal processing",
  failure:"Failure · choose retry or skip",
  transient:"Temporary fault · automatic retry",
  unknown:"Unconfirmed result · match receipt"
};

export function Launcher({task,period,caseId,blocked}:{task:Task;period:string;caseId:string;blocked:string}){
  const modal=useRef<HTMLDialogElement>(null);
  const [busy,wait]=useState(false);
  const [key,hold]=useState("");
  const [scenario,choose]=useState("normal");
  const [error,fail]=useState("");
  const go=useNavigate();
  async function launch(){
    if(busy||blocked)return;
    wait(true);
    const token=key||crypto.randomUUID();
    try{
      const run=await api<{id:string}>("tasks/"+task.id+"/sample",{method:"POST",period,key:token,
        version:task.version,body:{scenario}});
      go("/monitor?case="+caseId+"&period="+period+"&task="+run.id);
    }catch(err){
      if(err instanceof Fault&&err.problem.code!=="unavailable"){
        hold("");fail(err.problem.code==="invalid"?"Review the inputs and published revisions.":explain(err));
      }else{hold(token);fail("Response lost. Retry with the same request key.");}
    }finally{wait(false);}
  }
  return <div className="mLaunch">
    <FlaskConical/><span><strong>Workflow preview</strong> · {blocked||"Uses a separate copy with synthetic inputs"}</span>
    <button type="button" data-preview disabled={!!blocked} onClick={()=>modal.current?.showModal()}><Play/> Run sample</button>
    <dialog className="mDialog" ref={modal} onCancel={e=>{if(busy)e.preventDefault();}}>
      <h2>Run a sample copy</h2>
      <p>Test the order and dependencies of {task.rows.length} operations. The draft stays editable. No files or tools are opened.</p>
      <label>Scenario<select disabled={busy||!!key} name="scenario" value={scenario} onChange={e=>choose(e.target.value)}>
        {Object.entries(scenarios).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      {scenario!=="normal"&&<p>The first attempt of operation #{Math.min(2,task.rows.length)} will simulate this condition.</p>}
      {error&&<p role="alert">{error}</p>}
      <div><button type="button" disabled={busy} onClick={()=>modal.current?.close()}>Close</button>
        <button type="button" data-launch disabled={busy} className="primary" onClick={launch}>{key?"Retry request":"Start sample"}</button></div>
    </dialog>
  </div>;
}
