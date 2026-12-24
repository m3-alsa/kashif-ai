import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Archive,RefreshCw,ShieldCheck} from "lucide-react";
import type {Backup,Bundle,CleanupPreview,Location,Schedule,ScheduleInput} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {useLeaveGuard} from "../reviews/ReviewPanel";
import "../reviews/submissions.css";
import "./storage.css";

const tabs=["Backups","Schedules","Retention"];
const size=(n:number)=>n>=1048576?(n/1048576).toFixed(2)+" MiB":n.toLocaleString()+" B";
type View={period:string;tab:string};

export function Storage({period}:{period:string}){
  const [params]=useSearchParams();
  const tab=tabs.find(t=>params.get("tab")===t)??tabs[0];
  return <Desk key={tab} period={period} tab={tab}/>;
}

function Desk({period,tab}:View){
  const [tick,refresh]=useState(0),[busy,wait]=useState(false),[dirty,mark]=useState(false);
  const [editing,pick]=useState<Schedule>(),[message,say]=useState("");
  const token=useRef({signature:"",key:""});
  useLeaveGuard(busy,dirty);
  const {value,failed}=useResult(String(tick),async signal=>{
    const [locations,backups,bundles,rules,preview]=await Promise.all([
      all<Location>("storage/locations",period,signal),all<Backup>("backups",period,signal),
      all<Bundle>("bundles",period,signal),all<Schedule>("backup-schedules",period,signal),
      tab==="Retention"?api<CleanupPreview>("storage/cleanup-preview"):undefined]);
    return {locations,backups,bundles,rules,preview};
  });
  useEffect(()=>{
    if(busy||dirty||!value?.backups.some(b=>b.state==="running"))return;
    const timer=window.setTimeout(()=>refresh(n=>n+1),4000);
    return ()=>window.clearTimeout(timer);
  },[busy,dirty,value]);
  const dest=value?.locations.find(l=>l.purpose==="backup");
  async function send(path:string,body:object,version?:number){
    if(busy)return;
    const signature=JSON.stringify([path,body,version]);
    if(signature!==token.current.signature)token.current={signature,key:crypto.randomUUID()};
    wait(true);say("");
    try{
      await api(path,{period,method:version?"PUT":"POST",key:token.current.key,version,body});
      mark(false);pick(undefined);token.current.signature="";
      say(path.startsWith("backup-schedules")?"Schedule saved.":"Request queued. Refresh to check the result.");
      refresh(n=>n+1);
    }catch(error){
      if(error instanceof Fault)token.current.signature="";
      say(explain(error));
    }finally{wait(false);}
  }
  function select(rule?:Schedule){
    if(dirty&&!window.confirm("Discard unsaved changes?"))return;
    mark(false);pick(rule);
  }
  const initial=editing?.settings;
  const retention=tab==="Retention";
  return <section className="rvDesk archiveDesk">
    <div className="rvBar"><Archive/><h1>Backup & recovery</h1>
      {tabs.map(t=><Link key={t} aria-current={tab===t?"page":undefined} to={"?tab="+t}>{t}</Link>)}
      <button disabled={busy||dirty} onClick={()=>{pick(undefined);refresh(n=>n+1);}}><RefreshCw/>Refresh</button>
    </div>
    {message&&<p role="status">{message}</p>}
    {failed?<p role="alert">Storage unavailable. Refresh to retry.</p>:!value||!dest?<p>Checking registered storage…</p>:
    <div className="rvGrid">
      <article className="rvCard">
        <h2><ShieldCheck/>{dest.label}<small>{dest.available?"Online":"Service offline"}</small></h2>
        <div className="rvScroll">
          {tab==="Schedules"?<Rule key={editing?.id??"new"} {...{send,busy,mark,editing,initial,dest}}/>:
            <form onChange={()=>mark(true)} onSubmit={e=>{
              e.preventDefault();
              const reason=String(new FormData(e.currentTarget).get("reason")).trim();
              if(reason)void send(retention?"storage/cleanup":"backups",retention?
                {digest:value.preview!.digest,reason,confirmed:true}:{destination_ref:dest!.id,reason});
            }}>
            {value.preview?<><div className="storageStat"><strong>{size(value.preview.eligible_bytes)}</strong> eligible for removal</div>
              <p>{size(value.preview.protected_bytes)} protected · manual and retained copies stay intact.</p>
              <small>Eligibility expires {stamp(value.preview.expires_at)}. Refresh for a new preview.</small>
              <label><input type="checkbox" required/> Permanently remove only eligible scheduled backups</label></>:
              <><p>Include the database, originals, working copies and current Word files. A copy is listed only after verification.</p>
                <small>Local storage only. Protect this folder as sensitive data. Signatures protect integrity. Files remain unencrypted.</small></>}
            <label>Reason<textarea name="reason" required maxLength={4000} rows={3}/></label>
            <button className="rvPrimary" disabled={!dest.available||busy||(retention&&!value.preview?.eligible_bytes)}>
              {retention?"Confirm removal":"Create backup"}</button>
            </form>}
        </div>
      </article>
      <article className="rvCard">
        <h2>{tab==="Schedules"?"Schedules":"Verified archives"}<small>{tab==="Schedules"?value.rules.length:value.bundles.length}</small></h2>
        <div className="rvScroll">
          {tab==="Schedules"?<>
            <button disabled={busy} onClick={()=>select()}>New schedule</button>
            {value.rules.map(r=><button className="archiveRow" key={r.id} disabled={busy} onClick={()=>select(r)}>
              {r.settings.cadence} · {r.settings.local_time} {r.settings.zone} · keep {r.settings.keep_count}
              <small>{r.next_run_at?"Next run "+stamp(r.next_run_at):"Disabled"}</small></button>)}
          </>:<>
            {!value.bundles.length&&<p>No verified copies yet.</p>}
            {value.bundles.map(b=><details key={b.id}>
              <summary>{stamp(b.cutoff_at)} · {b.source}</summary>
              <small>Manifest reference</small><code>{b.manifest_ref}</code>
              <small>SHA-256</small><code>{b.manifest_digest}</code>
            </details>)}
            <h3>Attempts</h3>
            {value.backups.map(row=><div className="archiveRow" key={row.id}>
              <code>{row.id.slice(0,10)}</code><strong>{row.state}</strong>
              <small>{row.bundle_id?"Bundle "+row.bundle_id.slice(0,10):"No available bundle"}</small></div>)}
          </>}
        </div>
      </article>
    </div>}
  </section>;
}

function Rule({send,busy,mark,editing,initial,dest}:{send:(path:string,body:object,version?:number)=>Promise<void>;
  busy:boolean;mark:(v:boolean)=>void;editing?:Schedule;initial?:ScheduleInput;dest:Location}){
  const [weekly,choose]=useState(initial?.cadence==="weekly");
  return <form onChange={()=>mark(true)} onSubmit={e=>{
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const body:ScheduleInput={destination_ref:dest.id,cadence:weekly?"weekly":"daily",
      local_time:String(fields.get("clock")),zone:String(fields.get("zone")).trim(),keep_count:Number(fields.get("keep")),
      enabled:fields.has("enabled"),...(weekly?{weekday:Number(fields.get("weekday"))}:{})};
    void send("backup-schedules"+(editing?"/"+editing.id:""),body,editing?.version);
  }}>
    <strong>{editing?"Edit schedule":"New schedule"}</strong>
    <label>Frequency<select value={weekly?"weekly":"daily"} onChange={e=>choose(e.target.value==="weekly")}>
      <option value="daily">Daily</option><option value="weekly">Weekly</option>
    </select></label>
    {weekly&&<label>Day<select name="weekday" defaultValue={initial?.weekday??1}>
      {["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].map((day,i)=>
        <option key={day} value={i+1}>{day}</option>)}</select></label>}
    <label>Local time<input name="clock" required type="time" defaultValue={initial?.local_time??"02:00"}/></label>
    <label>Time zone<input name="zone" required maxLength={64} defaultValue={initial?.zone??Intl.DateTimeFormat().resolvedOptions().timeZone}/></label>
    <label>Copies to retain<input name="keep" type="number" min={1} max={9999} required defaultValue={initial?.keep_count??3}/></label>
    <label><input type="checkbox" name="enabled" defaultChecked={initial?.enabled??false}/> Enable automatic backups</label>
    <button className="rvPrimary" disabled={busy}>Save schedule</button>
  </form>;
}
