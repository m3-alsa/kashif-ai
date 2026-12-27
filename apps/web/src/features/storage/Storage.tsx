import {RecordTitle} from "../SectionTitle";
import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Archive,RefreshCw,ShieldCheck,CalendarClock,DatabaseBackup,History,Search,HardDrive,Copy,ArrowUpRight,Clock3} from "lucide-react";
import type {Backup,Bundle,Restore,Check,CleanupPreview,Location,Schedule,ScheduleInput} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {all} from "../assets/data";
import {stamp,useResult} from "../findings/data";
import {useLeaveGuard} from "../reviews/ReviewPanel";
import "../reviews/submissions.css";
import {Metric,State} from "../shell/RecordControls";
import "./storage.css";

const tabs=["Backups","Schedules","Retention","Recovery"];
const size=(n:number)=>n>=1073741824?(n/1073741824).toFixed(1)+" GiB":n>=1048576?
  (n/1048576).toFixed(2)+" MiB":n>=1024?(n/1024).toFixed(1)+" KiB":n.toLocaleString()+" B";
type View={period:string;tab:string};

export function Storage({period}:{period:string}){
  const [params]=useSearchParams();
  const tab=tabs.find(t=>params.get("tab")===t)??tabs[0];
  return <Desk key={tab} period={period} tab={tab}/>;
}

function Desk({period,tab}:View){
  const t=useText();
  const [tick,refresh]=useState(0),[busy,wait]=useState(false),[dirty,mark]=useState(false);
  const [editing,pick]=useState<Schedule>(),[message,say]=useState("");
  const [params,navigate]=useSearchParams();
  const [attempt,focus]=useState<string>();
  const [discovering,track]=useState<{ref:string;end:number}>();
  const token=useRef({signature:"",key:""});
  useLeaveGuard(busy,dirty);
  const {value,failed}=useResult(String(tick),async signal=>{
    const [locations,backups,bundles,rules,preview,restores]=await Promise.all([
      all<Location>("storage/locations",period,signal),all<Backup>("backups",period,signal),
      all<Bundle>("bundles",period,signal),all<Schedule>("backup-schedules",period,signal),
      api<CleanupPreview>("storage/cleanup-preview"),all<Restore>("restores",period,signal)]);
    return {locations,backups,bundles,rules,preview,restores};
  });
  useEffect(()=>{
    if(busy||dirty||!value)return;
    if(discovering&&value.bundles.some(b=>b.manifest_ref===discovering.ref)){
      track(undefined);say("Archive verified and added to this catalogue.");return;
    }
    if(discovering&&Date.now()>discovering.end){
      track(undefined);say("No verified entry yet. Check the reference, digest and archive files before retrying.");return;
    }
    if(!discovering&&![...value.backups,...value.restores].some(b=>b.state==="running"||b.state==="reconciling"))return;
    const timer=window.setTimeout(()=>refresh(n=>n+1),4000);
    return ()=>window.clearTimeout(timer);
  },[busy,dirty,value,discovering]);
  const dest=value?.locations.find(l=>l.purpose==="backup");
  async function send(path:string,body:object,version?:number){
    if(busy)return;
    const signature=JSON.stringify([path,body,version]);
    if(signature!==token.current.signature)token.current={signature,key:crypto.randomUUID()};
    wait(true);say("");
    try{
      // A restore creates a new attempt, even though the chosen bundle is versioned.
      const update=path.startsWith("backup-schedules/");
      const reply=await api<{restore_id?:string}>(path,{period,method:update?"PUT":"POST",key:token.current.key,version,body});
      if(reply.restore_id)focus(reply.restore_id);
      if(path==="bundles/rediscover")track({ref:String((body as {manifest_ref:string}).manifest_ref).toLowerCase(),end:Date.now()+60000});
      mark(false);pick(undefined);token.current.signature="";
      say(path.startsWith("backup-schedules")?"Schedule saved.":path==="bundles/rediscover"?"Verifying archive…":"Request queued.");
      refresh(n=>n+1);
    }catch(error){
      if(error instanceof Fault)token.current.signature="";
      say(explain(error));
    }finally{wait(false);}
  }
  function select(rule?:Schedule){
    if(dirty&&!window.confirm(t("Discard unsaved changes?")))return;
    mark(false);pick(rule);
  }
  const initial=editing?.settings;
  const retention=tab==="Retention";
  return <section className="rvDesk archiveDesk">
    <RecordTitle area="storage" title={t("Backup & recovery")} count={value?.bundles.length}>
      <div className="storageTools"><State value={dest?.available?"Online":dest?"Offline":"Checking"}/>
        <button disabled={busy||dirty} onClick={()=>{pick(undefined);refresh(n=>n+1);}}><RefreshCw/>{t("Refresh")}</button>
      </div>
    </RecordTitle>
    {value&&<div className="stats adminStats" aria-label={t("Storage sections")}>
      {([
        ["Backups",DatabaseBackup,"Low",value.bundles.length,"verified copies"],
        ["Schedules",CalendarClock,"Green",value.rules.filter(r=>r.settings.enabled).length,"enabled"],
        ["Retention",HardDrive,"Medium",size(value.preview.protected_bytes),"protected"],
        ["Recovery",History,"Violet",value.restores.length,"attempts"]
      ] as const).map(([name,icon,tone,amount,detail])=>
        <Metric key={name} icon={icon} label={t(name)} value={amount} tone={tone} selected={tab===name}
          onClick={()=>{if(tab!==name)navigate({tab:name});}}><small>{t(detail)}</small></Metric>)}
    </div>}
    {message&&<p role="status">{message==="Request queued."&&attempt&&value?.restores.find(r=>r.id===attempt)?
      t("Recovery attempt")+" · "+t(value.restores.find(r=>r.id===attempt)?.state??""):t(message)}</p>}
    {failed?<p role="alert">{t("Storage unavailable. Refresh to retry.")}</p>:!value||!dest?<p>{t("Checking registered storage…")}</p>:
    tab==="Recovery"?<Recovery {...{period,mark,send,busy}} initialBundle={params.get("bundle")} initialAttempt={attempt} target={value.locations.find(l=>l.purpose==="isolated_restore")}
      bundles={value.bundles} restores={value.restores}/>:<div className="rvGrid">
      <article className="rvCard">
        <h2><ShieldCheck/>{dest.label}<small>{dest.available?t("Online"):t("Service offline")}</small></h2>
        <div className="rvScroll">
          {tab==="Schedules"?<Rule key={editing?.id??"new"} {...{send,busy,mark,editing,initial,dest}}/>:
            <form onChange={()=>mark(true)} onSubmit={e=>{
              e.preventDefault();
              const reason=String(new FormData(e.currentTarget).get("reason")).trim();
              if(retention&&(!value.preview.eligible_bytes||!new FormData(e.currentTarget).has("confirmRemoval")))return;
              if(reason)void send(retention?"storage/cleanup":"backups",retention?
                {digest:value.preview!.digest,reason,confirmed:true}:{destination_ref:dest!.id,reason});
            }}>
            {retention?<><div className="storageStat"><strong>{size(value.preview.eligible_bytes)}</strong> {t("eligible for removal")}</div>
              <p>{size(value.preview.protected_bytes)} {t("protected · manual and retained copies stay intact.")}</p>
              <small>{t("Eligibility expires")} {stamp(value.preview.expires_at)}{t(". Refresh for a new preview.")}</small>
              <label><input type="checkbox" key={value.preview.digest} name="confirmRemoval" required/> {t("Permanently remove only eligible scheduled backups")}</label></>:
              <><p>{t("Include the database, originals, working copies and current Word files. A copy is listed only after verification.")}</p>
                <small>{t("New backups are encrypted. Keep the recovery key separate. Legacy copies remain unencrypted.")}</small></>}
            <label>{t("Reason")}<textarea name="reason" required maxLength={4000} rows={3}/></label>
            <button className="rvPrimary" disabled={!dest.available||busy||(retention&&!value.preview?.eligible_bytes)}>
              {retention?t("Confirm removal"):t("Create backup")}</button>
            </form>}
        </div>
      </article>
      <article className="rvCard archiveInventory">
        <h2>{tab==="Schedules"?t("Schedules"):t("Verified archives")}<small>{tab==="Schedules"?value.rules.length:value.bundles.length}</small></h2>
        <div className="rvScroll">
          {tab==="Schedules"?<>
            <button disabled={busy} onClick={()=>select()}>{t("New schedule")}</button>
            {value.rules.map(r=><button className="archiveRow" key={r.id} disabled={busy} onClick={()=>select(r)}>
              {t(r.settings.cadence==="daily"?"Daily":"Weekly")} · {r.settings.local_time} {r.settings.zone} {t("· keep")} {r.settings.keep_count}
              <small>{r.next_run_at?t("Next run")+" "+stamp(r.next_run_at):t("Disabled")}</small></button>)}
          </>:<Catalogue bundles={value.bundles} backups={value.backups}/>}
        </div>
      </article>
    </div>}
  </section>;
}

function Rule({send,busy,mark,editing,initial,dest}:{send:(path:string,body:object,version?:number)=>Promise<void>;
  busy:boolean;mark:(v:boolean)=>void;editing?:Schedule;initial?:ScheduleInput;dest:Location}){
  const t=useText();
  const [weekly,choose]=useState(initial?.cadence==="weekly");
  return <form onChange={()=>mark(true)} onSubmit={e=>{
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const body:ScheduleInput={destination_ref:dest.id,cadence:weekly?"weekly":"daily",
      local_time:String(fields.get("clock")),zone:String(fields.get("zone")).trim(),keep_count:Number(fields.get("keep")),
      enabled:fields.has("enabled"),...(weekly?{weekday:Number(fields.get("weekday"))}:{})};
    void send("backup-schedules"+(editing?"/"+editing.id:""),body,editing?.version);
  }}>
    <strong>{editing?t("Edit schedule"):t("New schedule")}</strong>
    <label>{t("Frequency")}<select value={weekly?"weekly":"daily"} onChange={e=>choose(e.target.value==="weekly")}>
      <option value="daily">{t("Daily")}</option><option value="weekly">{t("Weekly")}</option>
    </select></label>
    {weekly&&<label>{t("Day")}<select name="weekday" defaultValue={initial?.weekday??1}>
      {["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].map((day,i)=>
        <option key={day} value={i+1}>{t(day)}</option>)}</select></label>}
    <label>{t("Local time")}<input name="clock" required type="time" defaultValue={initial?.local_time??"02:00"}/></label>
    <label>{t("Time zone")}<input name="zone" required maxLength={64} defaultValue={initial?.zone??Intl.DateTimeFormat().resolvedOptions().timeZone}/></label>
    <label>{t("Copies to retain")}<input name="keep" type="number" min={1} max={9999} required defaultValue={initial?.keep_count??3}/></label>
    <label><input type="checkbox" name="enabled" defaultChecked={initial?.enabled??false}/> {t("Enable automatic backups")}</label>
    <button className="rvPrimary" disabled={busy}>{t("Save schedule")}</button>
  </form>;
}

type RecoveryProps={initialBundle:string|null;initialAttempt?:string;period:string;target?:Location;bundles:Bundle[];restores:Restore[];busy:boolean;
  mark:(v:boolean)=>void;send:(path:string,body:object,version?:number)=>Promise<void>};

function Recovery({period,target,bundles,restores,mark,send,busy,initialBundle,initialAttempt}:RecoveryProps){
  const t=useText();
  const [choice,choose]=useState(bundles.find(b=>b.id===initialBundle)?.id??bundles[0]?.id??"");
  const [selected,show]=useState(initialAttempt??restores[0]?.id);
  const current=bundles.find(b=>b.id===choice);
  const {value:checks,failed}=useResult(selected??"",signal=>selected?
    all<Check>("restores/"+selected+"/checks",period,signal):Promise.resolve([]));
  return <div className="rvGrid">
    <article className="rvCard">
      <h2>{target?.label??t("Recovery")}<small>{target?.available?t("Isolated · offline after restore"):t("Service offline")}</small></h2>
      <div className="rvScroll">
        <details open={!bundles.length}><summary>{t("Recover a missing catalogue entry")}</summary>
          <form onChange={()=>mark(true)} onSubmit={e=>{
            e.preventDefault();
            void send("bundles/rediscover",Object.fromEntries(new FormData(e.currentTarget)));
          }}>
            <label>{t("Manifest reference")}<input name="manifest_ref" required maxLength={36}/></label>
            <label>{t("Manifest SHA-256")}<input name="manifest_digest" required pattern="[0-9a-f]{64}"/></label>
            <button disabled={busy||!target?.available}>{t("Verify manifest")}</button>
          </form>
        </details>
        <p>{t("The lab runs without network access. The current database stays in use.")}</p>
        {current&&target?<form key={current.id} onChange={()=>mark(true)} onSubmit={e=>{
          e.preventDefault();
          const comparison=new FormData(e.currentTarget).get("comparison");
          void send("bundles/"+current.id+"/restores",{manifest_digest:current.manifest_digest,
            ...(comparison?{comparison_id:comparison}:{}),
            confirmed:true,isolated_target_ref:target.id},current.version);
        }}>
          <label>{t("Verified bundle")}<select value={choice} onChange={e=>choose(e.target.value)}>
            {bundles.map(b=><option key={b.id} value={b.id}>{stamp(b.cutoff_at)} · {b.id.slice(0,8)}</option>)}
          </select></label>
          <details className="restoreMeta">
            <summary>{size(current.size_bytes)} · {current.format_version===2?t("Encrypted"):t("Unencrypted")} · {current.source} · SHA-256</summary>
            <code>{current.manifest_digest}</code>
          </details>
          <label>{t("Compare with a later archive")}<select name="comparison" defaultValue="">
            <option value="">{t("Live register only")}</option>
            {bundles.filter(b=>b.format_version===2&&Date.parse(b.cutoff_at)>Date.parse(current.cutoff_at)).map(b=>
              <option key={b.id} value={b.id}>{stamp(b.cutoff_at)} · {b.id.slice(0,8)}</option>)}
          </select></label>
          <label><input required type="checkbox"/> {t("Restore only in the isolated lab")}</label>
          <button className="rvPrimary" disabled={busy||!target.available}>{t("Start isolated restore")}</button>
        </form>:<p>{t("No verified archive available.")}</p>}
      </div>
    </article>
    <article className="rvCard">
      <h2>{t("Recovery checks")} <small>{restores.length} {t("attempts")}</small></h2>
      <div className="rvScroll">
        {restores.length?<label>{t("Attempt")}<select value={selected} onChange={e=>show(e.target.value)}>
          {restores.map(r=><option key={r.id} value={r.id}>{t(r.state)} · {r.id.slice(0,10)}</option>)}
        </select></label>:<p>{t("No restore requested.")}</p>}
        {selected&&<><code>kashif-recovery-{selected.replace(/-/g,"")}</code>
          <p>{t("Verification does not authorize reopening. Review conflicts before any handover.")}</p></>}
        {failed?<p role="alert">{t("Checks unavailable.")}</p>:checks?.map(c=><div className="archiveRow" key={c.id}>
          <strong>{t(c.kind.replaceAll("_"," "))}</strong><State value={c.outcome}/><small>{c.reason}</small>
          {c.covered_until&&<small>{t("As of")} {stamp(c.covered_until)}</small>}
          {c.source_ref&&<details><summary>{t("Source & reviewer")}</summary>
            <code>{c.source_ref}</code><code>{c.reviewer_id}</code></details>}</div>)}
      </div>
    </article>
  </div>;
}

function Catalogue({bundles,backups}:{bundles:Bundle[];backups:Backup[]}){
  const t=useText();
  const [query,search]=useState("");
  const [copied,announce]=useState("");
  const rows=bundles.filter(b=>[b.id,b.manifest_ref,b.manifest_digest,b.source,stamp(b.cutoff_at)]
    .some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  async function copy(b:Bundle){
    try{
      await navigator.clipboard.writeText(b.manifest_ref+"\n"+b.manifest_digest);
      announce("Reference and SHA-256 copied.");
    }catch{announce("Select the reference and SHA-256 below to copy manually.");}
  }
  return <>
    <div className="search"><Search/><input type="search" aria-label={t("Search archives")}
      placeholder={t("Reference, date or SHA-256")} value={query} onChange={e=>search(e.target.value)}/></div>
    {copied&&<p role="status">{copied}</p>}
    {!rows.length&&<div className="archiveBlank"><Archive/><strong>{query?t("No matching archives"):t("No verified copies yet")}</strong>
      <small>{query?t("Check the reference or date."):t("Create a backup to record the first recovery point.")}</small></div>}
    {rows.map(b=><details className="archiveItem" key={b.id}>
      <summary>{stamp(b.cutoff_at)}<span>{size(b.size_bytes)}</span>
        <State value={b.format_version===2?"Encrypted":"Unencrypted"}/></summary>
      <small>{b.source} {t("· Manifest reference")}</small><code>{b.manifest_ref}</code>
      <small>SHA-256</small><code>{b.manifest_digest}</code>
      <div className="rvActions"><button onClick={()=>copy(b)}><Copy/>{t("Copy details")}</button>
        <Link to={"?tab=Recovery&bundle="+b.id}>{t("Review restore")} <ArrowUpRight/></Link></div>
    </details>)}
    <h3><Clock3/> {t("Backup attempts ·")} {backups.length}</h3>
    {!backups.length&&<small>{t("No backup requests yet.")}</small>}
    {backups.map(row=><div className="archiveRow" key={row.id}>
      <code title={row.id}>{row.id.slice(0,10)}</code><State value={row.state}/>
      <small>{row.bundle_id?t("Bundle")+" "+row.bundle_id.slice(0,10):row.state==="running"?t("Verification pending"):t("No available bundle")}</small>
    </div>)}
  </>;
}
