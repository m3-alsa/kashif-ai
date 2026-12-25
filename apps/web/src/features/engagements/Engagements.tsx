import {useEffect,useRef,useState} from "react";
import {Link,useNavigationType,useSearchParams} from "react-router";
import {Building2,CheckCircle2,Circle,ClipboardList,FileCheck2,Plus,RefreshCw,ShieldCheck,Users} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {actions,date,load,readiness,status,type Intent,type Data} from "./data";
import {CaseTabs} from "../access/ConsoleFrame";
import {Editor} from "./Editor";
import "./engagements.css";

export function Engagements({session}:{session:Session}) {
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
  if(error) return <section className="box"><p role="alert">This record is unavailable. Check access or reload.</p>
    <Link to="/engagements" onClick={()=>refresh(v=>v+1)}>Return to engagements</Link></section>;
  if(!data) return <p role="status">Loading engagements…</p>;
  const {client:c,job:j,scope:s}=data;
  const {checks,ready,grant,valid}=readiness(data,now);
  const draft=j?.status==="draft", active=j?.status==="active";
  const matches=(value:string)=>value.toLowerCase().includes(search.trim().toLowerCase());
  const jobs=data.jobs.filter(x=>manager?x.client_id===c?.id:matches(x.reference+" "+x.name+" "+x.client_name));
  const suspended=!!j && ((manager&&(!c?.active || (!!s&&!valid))) || (active && Date.parse(j.ends_at??"")<=now));
  const selectable=data.grants.some(g=>g.purpose==="assessment"&&status(g,now)==="valid");
  function button(kind:Intent["kind"],disabled=false,style="",label=actions[kind]) {
    return <button data-case-action={kind} disabled={disabled} className={style} onClick={()=>edit({kind})}>
      {(kind==="createClient"||kind==="createEngagement")&&<Plus/>}{label}</button>;
  }
  return <section data-loaded className="cases">
    <div className="heading">
      <div><h1>{manager?"Clients & engagements":"My engagements"}</h1>
        <p>{manager?"Manage authorizations, scope and team access.":"Current assignments within the authorized period."}</p></div>
      <div className="actions"><button aria-label="Reload engagements" onClick={()=>refresh(v=>v+1)}><RefreshCw/></button>
        {manager&&button("createClient",false,"primary")}</div>
    </div>
    <div className="caseGrid">
      <aside className="box caseList" ref={directory}>
        <h2>{manager?<><Building2/>Clients</>:<><ClipboardList/>Engagements</>}</h2>
        <input type="search" aria-label="Search directory" placeholder={manager?"Client name or reference":"Name or reference"} maxLength={120} value={search} onChange={e=>filter(e.target.value)}/>
        {manager&&data.clients.filter(x=>matches(x.name+" "+x.reference)).map(x=>
          <Link key={x.id} data-record={x.id} to={"?client="+x.id+keep} aria-current={c?.id===x.id?"page":undefined}>
            <strong><bdi>{x.name}</bdi></strong><small>{x.reference}{!x.active&&" · Inactive"}</small></Link>)}
        {manager&&search&&!data.clients.some(x=>matches(x.name+" "+x.reference))&&<p>No matching clients.</p>}
        {manager&&c&&<h2><ClipboardList/>Engagements</h2>}
        {jobs.map(x=><Link key={x.id} data-record={x.id} aria-current={x.id===id?"page":undefined} to={"?case="+x.id+(manager?"":"&period="+x.period_id)+keep}>
          <strong><bdi>{x.name}</bdi></strong><small>{!manager&&x.client_name+" · "}{x.reference} · {x.status}</small></Link>)}
        {!jobs.length&&<p>{!manager&&search?"No matching engagements.":"No engagements to show."}</p>}
        {manager&&c&&button("createEngagement",!c.active)}
      </aside>
      <div className="casePanels" key={id??clientId} role="region" aria-label="Engagement details" tabIndex={0}>
        {manager&&c&&<div className="box caseClient"><div><small>CLIENT · {c.reference}</small>
          <h2><bdi>{c.name}</bdi>{!c.active&&" · Inactive"}</h2></div>
          <div className="actions">
            {j&&<button type="button" data-show-grants onClick={()=>{
              permits.current?.focus({preventScroll:true});
              permits.current?.scrollIntoView({block:"nearest"});
            }}><FileCheck2/>Authorizations ({data.grants.length})</button>}
            {button("updateClient")}
          </div>
        </div>}
        {!j&&!c&&<div className="box"><h2>{manager?"Add your first client":"Select an engagement"}</h2>
          <p>{manager?"Create a client record, then record an authorization and save an engagement draft.":"Only current assignments are available."}</p></div>}
        {j&&<section className="box" data-case-state={j.status}>
          <div className="caseRow"><div><small>{j.client_name} / {j.reference}</small>
            <h2><bdi>{j.name}</bdi> <span className={"caseTag "+j.status}>{j.status}</span></h2></div>
            {manager&&draft&&button("editEngagement",suspended)}</div>
          <p className="caseDates">{date(j.starts_at)} – {date(j.ends_at)}</p>
          {active&&session.user.role==="analyst"&&!suspended&&<div>
            <Link className="button primary" data-case-new to={"/composer?case="+j.id+"&period="+j.period_id+"&task=new"}><Plus/> New task</Link>
          </div>}
          {j.status==="closed"&&<Link to={"/reports?"+new URLSearchParams({case:j.id,period:j.period_id})}>Open report archive</Link>}
          {active&&<CaseTabs id={j.id} period={j.period_id} active={active} canCreate={!suspended}/>}
          {active&&session.user.role==="analyst"&&suspended&&<p role="alert">This assignment is outside its authorized dates.</p>}
            {j.dictionary_version_id&&<Link data-pinned to={"/dictionary?revision="+j.dictionary_version_id}>
            {draft?"Selected dictionary":"Pinned dictionary"}{j.dictionary_version_id===data.edition?.id?" · Revision "+data.edition.revision:""}
          </Link>}
          {manager&&suspended&&<p role="alert">Access blocked. Check client status, authorization and dates.</p>}
          <div className="casePair">
            <section className="caseBlock"><h2><ShieldCheck/>Scope {s&&"· "+s.revision}</h2>
              {s?<><p>{grant&&grant.contract_ref+" · "}Effective {date(s.effective_at)}</p>
                <strong>Included</strong><p>{s.limits.join(" · ")}</p>
                <strong>Excluded</strong><p>{s.exclusions.join(" · ")||"None"}</p></>:<p>Choose an assessment authorization to define the scope.</p>}
              {manager&&draft&&button("addScope",!c?.active||!selectable)}
            </section>
            {manager&&<section className="caseBlock"><h2><Users/>Team</h2>
              {(["analyst","reviewer"] as const).map(role=>{
                const a=data.staff.find(v=>v.role===role&&!v.ends_at);
                const person=data.people.find(p=>p.id===a?.account_id);
                const available=data.people.some(p=>p.role===role&&p.is_active);
                return <div className="caseRow" key={role}><div><small>{role.toUpperCase()}</small>
                  <p>{person?person.display_name+(person.is_active?"":" · Disabled"):"Unassigned"}</p></div>
                  {(active||draft)&&(available?button(role,suspended,"",a?"Replace":"Assign"):<Link to="/accounts">Add account</Link>)}</div>;
              })}
              {!!data.staff.length&&<details><summary>Assignment history ({data.staff.length})</summary>
                {data.staff.map(a=><p key={a.id}>{a.role} · {data.people.find(p=>p.id===a.account_id)?.login}<br/>
                  {date(a.starts_at)} – {a.ends_at?date(a.ends_at):"Current"}</p>)}</details>}
            </section>}
          </div>
          {manager&&draft&&<section className="caseReadiness"><h2><FileCheck2/>Activation checklist</h2>
            <div>{checks.map(([label,ok])=><span key={label} className={ok?"ok":"pending"}>{ok?<CheckCircle2/>:<Circle/>}{label}</span>)}</div>
            {!data.edition&&<Link to="/dictionary">Publish a dictionary</Link>}
          </section>}
          {manager&&(draft||active)&&<div className="caseRow">{button("cancelEngagement",false,"danger")}
            {draft&&button("activate",!ready,"primary")}</div>}
        </section>}
        {manager&&c&&<section className="box" data-grants ref={permits} tabIndex={-1} aria-label="Authorizations">
          <div className="caseRow"><h2><FileCheck2/>Authorizations</h2>{button("grant",!c.active)}</div>
          {!data.grants.length&&<p>No authorizations recorded for this client.</p>}
          {data.grants.map(g=><article key={g.id} className="caseRow" data-permit={status(g,now)}>
            <div><strong>{g.contract_ref} · Revision {g.revision}</strong> <span className={"caseTag "+status(g,now)}>{status(g,now)}</span>
              <p>{g.purpose} · {g.grantor}{g.recipient_ref&&" → "+g.recipient_ref}</p>
              <p>{date(g.starts_at)} – {date(g.ends_at)}</p>
              <details><summary>Authorized limits</summary><p>{g.scope?.join(" · ")}</p></details></div>
            {!g.revoked_at&&<button className="danger" data-case-action="revoke" onClick={()=>edit({kind:"revoke",grant:g})}>Revoke</button>}
          </article>)}
        </section>}
      </div>
    </div>
    {intent&&<Editor data={data} intent={intent} period={session.period_id} close={()=>edit(undefined)} saved={saved}/>}
  </section>;
}
