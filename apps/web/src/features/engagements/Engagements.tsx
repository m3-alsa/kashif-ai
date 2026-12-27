import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {WorkspacePanel} from "../shell/WorkspacePanel";
import {useText} from "../../locale";
import {useEffect,useRef,useState} from "react";
import {Link,useNavigationType,useSearchParams} from "react-router";
import {Building2,CheckCircle2,Circle,ClipboardList,FileCheck2,Plus,RefreshCw,ShieldCheck,Users} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {actions,date,load,readiness,status,type Intent,type Data} from "./data";
import {CaseTabs} from "../access/ConsoleFrame";
import {Editor} from "./Editor";
import "./engagements.css";

export function Engagements({session}:{session:Session}) {
  const t=useText();
  const manager=session.user.role==="manager";
  const permits=useRef<HTMLElement>(null);
  const [params,navigate]=useSearchParams();
  const clientId=params.get("client"), id=params.get("case"), period=params.get("period");
  const [data,set]=useState<Data>();
  const [error,fail]=useState(false);
  const [revision,refresh]=useState(0);
  const [intent,edit]=useState<Intent>();
  const [next,open]=useState<Record<string,string>>();
  const search=params.get("q")??"";
  const keep=search?"&q="+encodeURIComponent(search):"";
  const action=useNavigationType();
  const directory=useRef<HTMLElement>(null);
  const restored=useRef("");
  function filter(text:string){
    const next=new URLSearchParams(params);
    if(text)next.set("q",text);else next.delete("q");
    navigate(next,{replace:true,preventScrollReset:true});
  }
  // Wait for the authorized directory to mount before restoring keyboard focus.
  useEffect(()=>{
    const key=id??clientId??"";
    if(!data||action!=="POP"||!key||restored.current===key)return;
    const link=directory.current?.querySelector<HTMLAnchorElement>('a[data-record="'+key+'"]');
    if(link){link.focus({preventScroll:true});link.scrollIntoView({block:"nearest"});restored.current=key;}
  },[id,clientId,data,action]);
  const [now,tick]=useState(Date.now);
  const recheck=manager?undefined:session;
  useEffect(()=>{
    const timer=setInterval(()=>tick(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    if(next){open(undefined);navigate(next);}
  },[next,navigate]);
  useEffect(()=>{
    let stale=false;
    set(undefined);fail(false);
    load(manager,clientId,id,period).then(value=>{
      if(!stale){set(value);tick(Date.now());}
    }).catch(()=>{if(!stale)fail(true);});
    return ()=>{stale=true;};
  },[clientId,id,period,manager,revision,recheck]);

  useEffect(()=>{
    function invalidate(){set(undefined);edit(undefined);refresh(v=>v+1);}
    window.addEventListener("live-revoked",invalidate);
    return ()=>window.removeEventListener("live-revoked",invalidate);
  },[]);
  function saved(key:string) {
    set(undefined);
    edit(undefined);
    if(intent?.kind==="createClient")open({client:key});
    else if(intent?.kind==="createEngagement")open({case:key});
    else refresh(v=>v+1);
  }
  if(error) return <section className="box"><p role="alert">{t("This record is unavailable. Check access or reload.")}</p>
    <Link to="/engagements" onClick={()=>refresh(v=>v+1)}>{t("Return to engagements")}</Link></section>;
  if(!data) return <p role="status">{t("Loading engagements…")}</p>;
  const {client:c,job:j,scope:s}=data;
  const {checks,ready,grant,valid}=readiness(data,now);
  const draft=j?.status==="draft", active=j?.status==="active";
  const start=Date.parse(j?.starts_at??""),end=Date.parse(j?.ends_at??"");
  const elapsed=end>start?Math.min(100,Math.max(0,Math.round(100*(now-start)/(end-start)))):null;
  const matches=(value:string)=>value.toLowerCase().includes(search.trim().toLowerCase());
  const jobs=data.jobs.filter(x=>manager?x.client_id===c?.id:matches(x.reference+" "+x.name+" "+x.client_name));
  const suspended=!!j && ((manager&&(!c?.active || (!!s&&!valid))) || (active && Date.parse(j.ends_at??"")<=now));
  const selectable=data.grants.some(g=>g.purpose==="assessment"&&status(g,now)==="valid");
  function button(kind:Intent["kind"],disabled=false,style="",label=actions[kind]) {
    return <button data-case-action={kind} disabled={disabled} className={style} onClick={()=>edit({kind})}>
      {(kind==="createClient"||kind==="createEngagement")&&<Plus/>}{t(label)}</button>;
  }
  return <section data-loaded className="cases">
    <div className="heading">
      <div><SectionTitle area="cases">{manager?t("Clients & engagements"):t("My engagements")}</SectionTitle>
        <p>{manager?t("Manage authorizations, scope and team access."):t("Current assignments within the authorized period.")}</p></div>
      <div className="actions"><button aria-label={t("Reload engagements")} onClick={()=>refresh(v=>v+1)}><RefreshCw/></button>
        {manager&&button("createClient",false,"primary")}</div>
    </div>
    <div className="caseGrid">
      <aside className="box caseList" ref={directory}>
        <h2>{manager?<><Building2/>{t("Clients")}</>:<><ClipboardList/>{t("Engagements")}</>}</h2>
        <div className="directorySearch"><input type="search" aria-label={t("Search directory")} placeholder={manager?t("Client name or reference"):t("Name or reference")} maxLength={120} value={search} onChange={e=>filter(e.target.value)}/></div>
        {manager&&<Paged rows={data.clients.filter(x=>matches(x.name+" "+x.reference))} selected={c?.id}>{pageRows=>pageRows.map(x=>
          <Link key={x.id} data-record={x.id} to={"?client="+x.id+keep} aria-current={c?.id===x.id?"page":undefined}>
            <span aria-hidden="true" className="directoryMark">{Array.from(x.name.trim())[0]?.toUpperCase()}</span>
            <strong><bdi>{x.name}</bdi></strong><small>{x.reference}{!x.active&&" · "+t("Inactive")}</small></Link>)}</Paged>}
        {manager&&search&&!data.clients.some(x=>matches(x.name+" "+x.reference))&&<p>{t("No matching clients.")}</p>}
        {manager&&c&&<h2><ClipboardList/>{t("Engagements")}</h2>}
        <Paged rows={jobs} selected={id??undefined}>{pageRows=>pageRows.map(x=><Link key={x.id} data-record={x.id} aria-current={x.id===id?"page":undefined} to={"?case="+x.id+(manager?"":"&period="+x.period_id)+keep}>
          <span aria-hidden="true" className="directoryMark"><ClipboardList/></span>
          <strong><bdi>{x.name}</bdi></strong><small>{!manager&&x.client_name+" · "}{x.reference} · {t(x.status)}</small></Link>)}</Paged>
        {!jobs.length&&<p>{!manager&&search?t("No matching engagements."):t("No engagements to show.")}</p>}
        {manager&&c&&button("createEngagement",!c.active)}
      </aside>
      <div className="casePanels" key={id??clientId} role="region" aria-label={t("Engagement details")} tabIndex={0}>
        {manager&&c&&<div className="box caseClient"><div><small>{t("CLIENT ·")} {c.reference}</small>
          <h2><bdi>{c.name}</bdi>{!c.active&&" · "+t("Inactive")}</h2></div>
          <div className="actions">
            {j&&<button type="button" data-show-grants onClick={()=>{
              permits.current?.focus({preventScroll:true});
              permits.current?.scrollIntoView({block:"nearest"});
            }}><FileCheck2/>{t("Authorizations (")}{data.grants.length})</button>}
            {button("updateClient")}
          </div>
        </div>}
        {!j&&!c&&<div className="box"><h2>{manager?t("Add your first client"):t("Select an engagement")}</h2>
          <p>{manager?t("Create a client record, then record an authorization and save an engagement draft."):t("Only current assignments are available.")}</p></div>}
        {j&&<section className="box" data-case-state={j.status}>
          <WorkspacePanel job={j} to={"/engagements?"+new URLSearchParams(manager?{client:j.client_id,case:j.id}:{case:j.id,period:j.period_id})}/>
          <div className="caseRow"><div><small>{j.client_name} / {j.reference}</small>
            <h2><bdi>{j.name}</bdi> <span className={"caseTag "+j.status}>{t(j.status)}</span></h2></div>
            {manager&&draft&&button("editEngagement",suspended)}</div>
          <div className="caseWindow"><p className="caseDates">{date(j.starts_at)} – {date(j.ends_at)}</p>
            {active&&elapsed!==null&&<label>{t("Time elapsed")} · {elapsed}%<progress max={100} value={elapsed}/></label>}
          </div>
          {active&&session.user.role==="analyst"&&!suspended&&<div>
            <Link className="button primary" data-case-new to={"/composer?case="+j.id+"&period="+j.period_id+"&task=new"}><Plus/> {t("New task")}</Link>
          </div>}
          {j.status==="closed"&&<Link to={"/reports?"+new URLSearchParams({case:j.id,period:j.period_id})}>{t("Open report archive")}</Link>}
          {active&&<CaseTabs id={j.id} period={j.period_id} active={active} canCreate={!suspended}/>}
          {active&&session.user.role==="analyst"&&suspended&&<p role="alert">{t("This assignment is outside its authorized dates.")}</p>}
            {j.dictionary_version_id&&<Link data-pinned to={"/dictionary?revision="+j.dictionary_version_id}>
            {draft?t("Selected dictionary"):t("Pinned dictionary")}{j.dictionary_version_id===data.edition?.id?" "+t("· Revision")+" "+data.edition.revision:""}
          </Link>}
          {manager&&suspended&&<p role="alert">{t("Access blocked. Check client status, authorization and dates.")}</p>}
          <div className="casePair">
            <section className="caseBlock"><h2><ShieldCheck/>{t("Scope")} {s&&"· "+s.revision}</h2>
              {s?<><p>{grant&&grant.contract_ref+" · "}{t("Effective")} {date(s.effective_at)}</p>
                <strong>{t("Included")}</strong><p>{s.limits.join(" · ")}</p>
                {manager&&s.targets?.length?<><strong>{t("Authorized IP addresses and ports")}</strong>
                  {s.targets.map((item,i)=><p key={i}><bdi>{item.limit}</bdi> · <bdi dir="ltr">{item.address} {item.ports.join(", ")}</bdi></p>)}</>:null}
                <strong>{t("Excluded")}</strong><p>{s.exclusions.join(" · ")||t("None")}</p></>:<p>{t("Choose an assessment authorization to define the scope.")}</p>}
              {manager&&draft&&button("addScope",!c?.active||!selectable)}
            </section>
            {manager&&<section className="caseBlock"><h2><Users/>{t("Team")}</h2>
              {(["analyst","reviewer"] as const).map(role=>{
                const a=data.staff.find(v=>v.role===role&&!v.ends_at);
                const person=data.people.find(p=>p.id===a?.account_id);
                const available=data.people.some(p=>p.role===role&&p.is_active);
                return <div className="caseRow" key={role}><div><small>{t(role).toUpperCase()}</small>
                  <p>{person?person.display_name+(person.is_active?"":" · "+t("Disabled")):t("Unassigned")}</p></div>
                  {(active||draft)&&(available?button(role,suspended,"",a?"Replace":"Assign"):<Link to="/accounts">{t("Add account")}</Link>)}</div>;
              })}
              {!!data.staff.length&&<details><summary>{t("Assignment history (")}{data.staff.length})</summary>
                {data.staff.map(a=><p key={a.id}>{t(a.role)} · {data.people.find(p=>p.id===a.account_id)?.login}<br/>
                  {date(a.starts_at)} – {a.ends_at?date(a.ends_at):t("Current")}</p>)}</details>}
            </section>}
          </div>
          {manager&&draft&&<section className="caseReadiness"><h2><FileCheck2/>{t("Activation checklist")}</h2>
            <div>{checks.map(([label,ok])=><span key={label} className={ok?"ok":"pending"}>{ok?<CheckCircle2/>:<Circle/>}{t(label)}</span>)}</div>
            {!data.edition&&<Link to="/dictionary">{t("Publish a dictionary")}</Link>}
          </section>}
          {manager&&(draft||active)&&<div className="caseRow">{button("cancelEngagement",false,"danger")}
            {draft&&button("activate",!ready,"primary")}</div>}
        </section>}
        {manager&&c&&<section className="box" data-grants ref={permits} tabIndex={-1} aria-label={t("Authorizations")}>
          <div className="caseRow"><h2><FileCheck2/>{t("Authorizations")}</h2>{button("grant",!c.active)}</div>
          {!data.grants.length&&<p>{t("No authorizations recorded for this client.")}</p>}
          {data.grants.map(g=><article key={g.id} className="caseRow" data-permit={status(g,now)}>
            <div><strong>{g.contract_ref} {t("· Revision")} {g.revision}</strong> <span className={"caseTag "+status(g,now)}>{t(status(g,now))}</span>
              <p>{t(g.purpose)} · {g.grantor}{g.recipient_ref&&" → "+g.recipient_ref}</p>
              <p>{date(g.starts_at)} – {date(g.ends_at)}</p>
              <details><summary>{t("Authorized limits")}</summary><p>{g.scope?.join(" · ")}</p></details></div>
            {!g.revoked_at&&<button className="danger" data-case-action="revoke" onClick={()=>edit({kind:"revoke",grant:g})}>{t("Revoke")}</button>}
          </article>)}
        </section>}
      </div>
    </div>
    {intent&&<Editor data={data} intent={intent} period={session.period_id} close={()=>edit(undefined)} saved={saved}/>}
  </section>;
}
