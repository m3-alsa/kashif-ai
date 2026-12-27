import {useText} from "../../locale";
import {useCallback,useContext,useEffect,useRef,useState} from "react";
import {useNavigate} from "react-router";
import {ArrowUpRight,Bell,Check,CheckCheck,RefreshCw,ShieldAlert,Wifi,WifiOff,X} from "lucide-react";
import type {Alert,Notice,Session,Engagement} from "../../../../../docs/api/contracts";
import {api,explain} from "../access/api";
import {changed,Connection} from "./channel";
import "./live.css";

type Feed={items:Notice[];alerts:Alert[]};
const names:Record<string,string>={
  risk_revoked:"Risk acceptance revoked",risk_expired:"Risk acceptance expired",
  broker_unavailable:"Message broker unavailable",broker_reminder:"Broker outage continues",
  assignment_started:"Engagement assigned",assignment_changed:"Assignment transferred to you",
  evidence_waiting:"File processing needs review",evidence_failed:"File processing failed",
  evidence_partial:"Incomplete evidence coverage",evidence_completed:"Evidence processed",
  evidence_paused:"File processing paused",evidence_cancelled:"File processing cancelled",
  sample_waiting:"Sample needs a decision",sample_failed:"Sample failed",sample_partial:"Sample coverage gap",
  sample_completed:"Sample completed",sample_paused:"Sample paused",sample_cancelled:"Sample cancelled"
};
const date=(v:string)=>new Date(v).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB",{dateStyle:"medium",timeStyle:"short"});
const urgent=(a:Alert)=>!a.acknowledged_at&&!a.resolved_at&&a.severity==="critical";

async function pages<T extends {id:string}>(route:string){
  const items=new Map<string,T>();
  let next:string|null=null;
  do{
    const page:{items:T[];next_cursor:string|null}=await api(route+"?limit=100"+(next?"&cursor="+encodeURIComponent(next):""));
    for(const item of page.items)items.set(item.id,item);
    next=page.next_cursor;
  }while(next);
  return Array.from(items.values());
}

export function Inbox({session}:{session:Session}){
  const t=useText();
  const status=useContext(Connection);
  const go=useNavigate();
  const dialog=useRef<HTMLDialogElement>(null);
  const bell=useRef<HTMLButtonElement>(null);
  const [tab,open]=useState("Latest");
  const [feed,set]=useState<Feed>();
  const [error,fail]=useState("");
  const [busy,lock]=useState(false);
  const [ack,confirm]=useState<Alert>();
  const [markAll,bulk]=useState(false);
  const manager=session.user.role==="manager";
  const seq=useRef(0);
  const refresh=useCallback(async()=>{
    const call=++seq.current;
    if(document.hidden||!navigator.onLine){set(undefined);return;}
    try{
      const [items,alerts]=await Promise.all([pages<Notice>("notifications"),manager?pages<Alert>("alerts"):[]]);
      if(call!==seq.current)return;
      set({items,alerts:alerts.sort((a,b)=>Number(urgent(b))-Number(urgent(a)))});
    }catch{if(call===seq.current)set(undefined);}
  },[manager]);
  useEffect(()=>{
    const guard=()=>{set(undefined);confirm(undefined);bulk(false);void refresh();};
    const events=["live-revoked","offline","online","pageshow"];
    document.addEventListener("visibilitychange",guard);
    window.addEventListener("live-notifications",refresh);
    events.forEach(k=>window.addEventListener(k,guard));
    void refresh();
    const timer=setInterval(refresh,status==="Live"?60000:8000);
    return ()=>{
      ++seq.current;clearInterval(timer);
      document.removeEventListener("visibilitychange",guard);
      window.removeEventListener("live-notifications",refresh);
      events.forEach(k=>window.removeEventListener(k,guard));
    };
  },[refresh,status]);
  const unread=feed?.items.filter(n=>!n.read_at)??[];
  const critical=feed?.alerts.filter(urgent)??[];
  const items=tab==="Latest"?feed?.items.slice(0,5):tab==="Unread"?unread:feed?.items;
  function switchTab(next:string){open(next);confirm(undefined);bulk(false);fail("");}
  async function act(fn:()=>Promise<void>){
    if(busy)return;
    lock(true);fail("");
    try{await fn();}
    catch(e){fail(explain(e));}
    finally{lock(false);bulk(false);confirm(undefined);changed("notifications");}
  }
  async function read(n:Notice){
    if(!n.read_at)await api("notifications/"+n.id+"/read",{method:"POST",body:{read:true},
      version:n.version,key:crypto.randomUUID(),period:session.period_id});
  }
  async function visit(n:Notice){
    await read(n);
    if(n.alert_id){switchTab("Incidents");return;}
    if(["risk_expired","risk_revoked"].includes(n.kind)&&n.object_ref&&manager){
      dialog.current?.close();
      go("/followups?"+new URLSearchParams({cycle:n.object_ref,period:session.period_id,tab:"Risk"}));
      return;
    }
    if(n.object_ref){
      const item=await api<Engagement>("engagements/"+n.object_ref);
      dialog.current?.close();
      go((/^(sample|evidence)_/.test(n.kind)?"/workspace":"/engagements")+"?case="+item.id+"&period="+item.period_id);
    }
  }
  return <>
    <span className="liveStatus" data-link={status} title={t("Update channel · task state is independent")}>
      {status==="Live"?<Wifi/>:<WifiOff/>}{status==="Live"?t("Live"):t(status)+" · REST"}</span>
    <button ref={bell} className="liveBell" data-bell aria-label={t("Notifications")+", "+(feed?unread.length+" "+t("Unread"):t("Checking"))}
      onClick={()=>{switchTab("Latest");void refresh();dialog.current?.showModal();}}>
      <Bell/><span className="bellCount">{feed?unread.length:"–"}</span>{critical.length>0&&<i/>}
    </button>
    <dialog className="liveInbox" ref={dialog} aria-label={t("Notification center")}
      onClose={()=>{switchTab("Latest");bell.current?.focus();}}>
      <div className="liveRow"><h2>{t("Notifications")}</h2>
        <button onClick={()=>void refresh()} aria-label={t("Refresh notifications")}><RefreshCw/></button>
        <button aria-label={t("Close notifications")} onClick={()=>dialog.current?.close()}><X/></button></div>
      <nav>{["Latest","All","Unread",...(manager?["Incidents"]:[])].map(tabName=>
        <button key={tabName} data-feed={tabName} aria-pressed={tabName===tab} onClick={()=>switchTab(tabName)}>
          {t(tabName)}{tabName==="Unread"?" "+unread.length:""}</button>)}</nav>
      {error&&<p role="alert">{t(error)}</p>}
      {!feed?<p role="status">{t("Checking access to notifications…")}</p>:<>
        {tab!=="Incidents"&&critical.length>0&&<button className="liveHot" onClick={()=>switchTab("Incidents")}>
          <ShieldAlert/> {critical.length} {t("critical · Awaiting acknowledgement")}</button>}
        {tab==="Incidents"?<>
          <p>{t("Reading a notice does not acknowledge an incident. Recovery requires a healthy measurement.")}</p>
          {feed.alerts.length===0&&<p>{t("No incidents recorded.")}</p>}
          {feed.alerts.map(a=><article key={a.id} className={urgent(a)?"urgent":""}>
            <strong>{t("Message broker · Cycle")} {a.cycle} · {t(a.severity)}</strong>
            <small>{t("Opened")} {date(a.opened_at)} · {a.id.slice(0,8)}</small>
            {a.acknowledged_at&&<small>{t("Acknowledged")} {date(a.acknowledged_at)}</small>}
            {a.resolved_at?<small>{t("Resolved")} {date(a.resolved_at)}</small>:<small>{t("Open · Waiting for recovery")}</small>}
            {!a.resolved_at&&!a.acknowledged_at&&<button disabled={busy} data-ack onClick={()=>{
              if(ack?.id!==a.id){confirm(a);return;}
              void act(async()=>{await api("alerts/"+a.id+"/ack",{method:"POST",period:session.period_id,
                version:a.version,key:crypto.randomUUID(),body:{cycle:a.cycle}});});
            }}>{ack?.id===a.id?t("Confirm cycle")+" "+a.cycle:t("Acknowledge")}</button>}
          </article>)}
        </>:<>
          <div className="liveRow"><span>{tab==="Latest"?t("Latest five"):items?.length+" "+t("notices")}</span>
            {!!unread.length&&<button disabled={busy} onClick={()=>{
              if(!markAll){bulk(true);return;}
              void act(async()=>{for(const item of unread)await read(item);});
            }}><CheckCheck/>{markAll?t("Confirm read all"):t("Mark all read")}</button>}</div>
          {!items?.length&&<p>{t("No notifications in this view.")}</p>}
          {items?.map(n=><article key={n.id} data-notice={n.kind} data-unread={!n.read_at}>
            <div className="liveRow"><strong>{t(names[n.kind]??"Update")}</strong>
              {!n.read_at&&<button data-read disabled={busy} onClick={()=>void act(()=>read(n))}><Check/> {t("Mark read")}</button>}</div>
            <small>{date(n.created_at)} · {n.read_at?t("Read"):t("Unread")} · {(n.object_ref??n.alert_id)?.slice(0,8)}</small>
            <button disabled={busy} onClick={()=>void act(()=>visit(n))}>
              {n.alert_id?t("View incidents"):/^(sample|evidence)_/.test(n.kind)?t("View operations"):t("View engagement")}<ArrowUpRight/></button>
          </article>)}
          {tab==="Latest"&&<button className="primary" onClick={()=>switchTab("All")}>{t("View all notifications")}</button>}
        </>}
      </>}
    </dialog>
  </>;
}
