import {KashifLogo} from "../../Brand";
import {readerSources} from "../readers/library";
import {scanViews} from "../scan/labels";
import {WorkspaceSlot} from "../shell/WorkspacePanel";
import {DisplaySettings,Language,ThemeToggle,useText} from "../../locale";
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {Link,useLocation} from "react-router";
import {Maximize2,Minimize2,Search,Settings2,ChevronDown,Plus,Activity,BookOpen,BriefcaseBusiness,ChevronRight,ClipboardList,FileCheck2,FileSearch,FlaskConical,
  KeyRound,LayoutDashboard,Library,Database,Menu,Network,ShieldAlert,PanelLeftClose,PanelLeftOpen,ShieldCheck,Users,X,type LucideIcon} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {Inbox} from "../live/Inbox";
import "./console.css";

type Destination=[string,string,LucideIcon];
const cases=["/composer","/monitor","/workspace","/files","/assets","/findings","/submissions","/reports"];
const destinations:Destination[]=[
  ["/engagements","Overview",BriefcaseBusiness],["/composer","Tasks",ClipboardList],
  ["/workspace","Operations",Activity],["/files","Evidence",FileCheck2],["/assets","Assets",Network],
  ["/findings","Findings",ShieldAlert],["/submissions","Submissions",ClipboardList],["/reports","Reports",FileCheck2]
];

type CaseRef={id:string;period:string;canCreate:boolean};
const CaseContext=createContext<(value?:CaseRef)=>void>(()=>{});
type Child={to:string;name:string;current:boolean;icon?:LucideIcon};

/** Preserve the period in every link. The destination must still authorize the request. */
export function CaseTabs({id,period,active=true,canCreate=true}:{id:string;period:string;active?:boolean;canCreate?:boolean}){
  const {pathname}=useLocation();
  const t=useText();
  const publish=useContext(CaseContext);
  useEffect(()=>{
    if(!active)return;
    publish({id,period,canCreate});
    return ()=>publish();
  },[id,period,canCreate,publish,active]);
  const suffix="?"+new URLSearchParams({case:id,period});
  return <div className="caseTabs" role="navigation" aria-label={t("Engagement sections")}>
    {destinations.slice(0,active?destinations.length:2).map(([path,label,Icon])=>
      <Link key={path} to={path+suffix} aria-current={(pathname==="/monitor"?"/workspace":pathname)===path?"page":undefined}
        data-files={pathname==="/engagements"&&path==="/files"||undefined} data-tasks={pathname==="/engagements"&&path==="/composer"||undefined} data-workspace={pathname==="/engagements"&&path==="/workspace"||undefined}>
        <Icon/>{t(label)}</Link>)}
  </div>;
}

type ShellProps={session:Session;signOut:ReactNode;children:ReactNode};
export function ConsoleFrame(props:ShellProps){
  return <UnifiedShell {...props}/>;
}

function UnifiedShell({session,signOut,children}:ShellProps){
  const t=useText();
  const location=useLocation();
  const {pathname,search}=location;
  const query=new URLSearchParams(search);
  const id=query.get("case"),period=query.get("period"),inCase=cases.includes(pathname);
  const manager=session.user.role==="manager";
  const [context,publish]=useState<CaseRef>();
  const [expanded,toggle]=useState<Record<string,boolean>>({});
  const [slot,setSlot]=useState<HTMLDivElement|null>(null);
  const [focused,focus]=useState(false);
  const [narrow,collapse]=useState(false);
  const drawer=useRef<HTMLDialogElement>(null);
  const [mobile,open]=useState(false);
  useEffect(()=>focus(false),[pathname]);
  const active=inCase?"/engagements":pathname.startsWith("/integrations")?"/integrations":pathname;
  const work:Destination[]=[["/","Dashboard",LayoutDashboard],["/engagements",manager?"Clients & engagements":"My engagements",BriefcaseBusiness],["/followups","Follow-ups",ClipboardList]];
  const resources:Destination[]=[["/scan-tools","Scan tools",ShieldCheck],["/integrations","File readers",FileSearch],["/dictionary","Dictionary",Library],["/knowledge","Knowledge",Database]];
  const admin:Destination[]=[["/settings","Platform settings",Settings2],["/components","Components",Activity],["/storage","Backups",Database],["/accounts","Employees",Users],["/audit","Audit log",ShieldCheck],["/api-explorer","API explorer",BookOpen]];
  const title=pathname==="/training"?"Training lab":pathname==="/engagements"?"Engagements":pathname==="/monitor"?"Task monitor":pathname==="/composer"&&query.get("task")==="new"?"New task":
    [...work,...resources,...admin,...destinations].find(([path])=>path===(inCase?pathname:active))?.[1]??"Account";
  useEffect(()=>{
    toggle({});
    document.title=t(title)+" · kashif AI";
    drawer.current?.close();
    open(false);
  },[location.key,title,t]);
  useEffect(()=>{
    const media=matchMedia("(min-width: 761px)");
    const close=()=>{if(media.matches)drawer.current?.close();};
    media.addEventListener("change",close);
    return ()=>media.removeEventListener("change",close);
  },[]);
  function childrenFor(parent:string):Child[]{
    if(parent==="/scan-tools"){
      const options=scanViews[session.user.role];
      return options.map(([id,name])=>({name,to:parent+"?view="+id,
        current:pathname===parent&&(query.get("view")??options[0][0])===id}));
    }
    const tab=query.get("tab");
    if(parent==="/engagements"&&context&&active===parent){
      const suffix="?"+new URLSearchParams({case:context.id,period:context.period});
      const list:Child[]=[];
      const analyst=session.user.role==="analyst";
      const current=pathname==="/monitor"?"/workspace":pathname;
      for(const [path,name,icon] of destinations){
        const alt=path==="/reports"&&manager&&query.has("stage")?"delivery":
          path==="/composer"&&query.get("task")==="new"?"new":
          path==="/assets"&&query.get("view")==="table"?"table":
          analyst&&path==="/findings"&&query.get("view")==="compare"?"compare":"";
        list.push({name,icon,to:path+suffix,current:current===path&&!alt});
        if(path==="/composer"&&analyst&&context.canCreate)
          list.push({name:"New task",icon:Plus,to:path+suffix+"&task=new",current:pathname===path&&alt==="new"});
        if(path==="/reports"&&manager&&current===path)
          list.push({name:"Delivery & closure",to:path+suffix+"&stage=receipt",current:alt==="delivery"});
        if(path==="/assets"&&current===path)list.push({name:"Asset table",to:path+suffix+"&view=table",current:alt==="table"});
        if(path==="/findings"&&analyst&&current===path)
          list.push({name:"Compare batches",to:path+suffix+"&view=compare",current:alt==="compare"});
      }
      return list;
    }
    if(parent==="/integrations")return readerSources.map(source=>{
      const to=parent+"/"+source;
      return {name:source==="nmap"?"Nmap XML":source==="csv"?"CSV":source==="nuclei"?"Nuclei JSONL":
        "Findings · "+source.slice(7).toUpperCase(),to,current:pathname===to};
    });
    if(parent==="/accounts")return ["manager","analyst","reviewer"].map(role=>({
      name:role[0].toUpperCase()+role.slice(1)+"s",to:parent+"?role="+role,
      current:pathname===parent&&query.get("role")===role
    }));
    if(parent==="/components")return ["ready","degraded","unavailable","unknown","stale","disabled"].map(s=>({
      name:s[0].toUpperCase()+s.slice(1),to:parent+"?status="+s,current:pathname===parent&&query.get("status")===s
    }));
    const tabs=parent==="/storage"?["Backups","Schedules","Retention","Recovery"]:parent==="/knowledge"?(manager?["Imports","References","Suggestions","Deadlines"]:["References","Suggestions"]):
      parent==="/followups"?["Responsibility","Deadline","Risk","Proof","History"]:[];
    return tabs.map(name=>{
      const params=new URLSearchParams({tab:name});
      const cycle=query.get("cycle");
      if(parent==="/followups"&&pathname===parent&&period&&cycle){
        params.set("cycle",cycle);params.set("period",period);
      }
      return {name,to:parent+"?"+params,current:pathname===parent&&(tab??tabs[0])===name};
    });
  }
  function group(label:string,links:Destination[]){
    return <><h3>{t(label)}</h3>{links.map(([to,name,Icon])=>{
      const items=childrenFor(to),selected=active===to;
      const visible=expanded[to]??selected;
      return <div className="railGroup" key={to} data-selected={selected}>
        <div className="railHead">
          <Link to={to} aria-label={t(name)} title={t(name)} aria-current={selected?"page":undefined}><Icon/><span>{t(name)}</span></Link>
          {!!items.length&&<button type="button" aria-label={t(name)+" "+t("sections")} aria-expanded={visible}
            onClick={()=>toggle({...expanded,[to]:!visible})}><ChevronDown/></button>}
        </div>
        {!!items.length&&visible&&<div className="railChildren" role="group" aria-label={t(name)}>
          {items.map(({to:href,name:text,current,icon:Glyph})=>
            <Link key={href} to={href} aria-current={current?"page":undefined}>{Glyph?<Glyph/>:<i/>}{t(text)}</Link>)}
        </div>}
      </div>;
    })}</>;
  }
  const menu=(compact:boolean)=><>
    <div className="appBrand"><Link to="/" aria-label={t("kashif AI home")}><KashifLogo collapsed={false} subtitle={t("Network Security Assessment")}/></Link>
      {compact&&<button className="icon" aria-label={t("Close navigation")} onClick={()=>drawer.current?.close()}><X/></button>}</div>
    <nav data-app-nav aria-label={t("Platform")}>
      {!compact&&<div className="workspaceSlot" ref={setSlot}/>}
      {!context&&<Link className="railContext" to="/engagements" title={t("Directory")}>
        <BriefcaseBusiness/><span>{t("Engagements")}<small>{t("Directory")}</small></span><ChevronRight/></Link>}
      {group("Workspace",work)}
      {group("Resources",resources)}
      {manager&&group("Administration",admin)}
      {group("Training",[["/training","Training lab",FlaskConical]])}
      <Link to="/sample" state={{returnTo:pathname+search}} title={t("Sample workspace")} aria-label={t("Sample workspace")}><FlaskConical/><span>{t("Sample workspace")}</span></Link>
    </nav>
    <div className="appTools">
      <Link to="/password" title={t("Change password")}><KeyRound/><span>{t("Change password")}</span></Link>
      {signOut}
    </div>
  </>;
  return <div className={"appFrame"+(narrow?" appCompact":"")} data-focus={focused}>
    <a className="skip" href="#app-main">{t("Skip to content")}</a>
    <aside className="appSide">{menu(false)}</aside>
    <dialog className="appDrawer" ref={drawer} aria-label={t("Mobile navigation")} onClose={()=>open(false)}>
      {mobile&&menu(true)}
    </dialog>
    <div className="appBody">
      <header className="appBar">
        <button className="icon appToggle" aria-label={t("Toggle sidebar")} aria-expanded={!narrow} onClick={()=>collapse(!narrow)}>
          {narrow?<PanelLeftOpen/>:<PanelLeftClose/>}</button>
        <button className="icon" data-open-nav aria-label={t("Open navigation")} aria-expanded={mobile} onClick={()=>{open(true);drawer.current?.showModal();}}><Menu/></button>
        <div className="appPath">
          {pathname!=="/"&&<><Link to="/">{t("Home")}</Link><ChevronRight/></>}
          {inCase&&id&&period&&<><Link to={"/engagements?"+new URLSearchParams({case:id,period})}>{t("Engagement")}</Link><ChevronRight/></>}
          <b>{t(title)}</b>
        </div>
        <RouteSearch key={location.key} pages={[...work,...childrenFor("/engagements").filter(item=>item.icon).map(({to,name,icon}):Destination=>[to,name,icon!]),...resources,...(manager?admin:[]),["/training","Training lab",FlaskConical]]}/>
        <button className="icon focusMode" aria-label={t("Focus mode")} aria-pressed={focused} title={t("Focus mode")} onClick={()=>focus(!focused)}>
          {focused?<Minimize2/>:<Maximize2/>}</button>
        <Language/><ThemeToggle/><DisplaySettings/>
        <Inbox session={session}/>
        <div className="accountBadge">
          <span className="accountInitials" aria-hidden="true">{session.user.display_name.trim().split(/\s+/).slice(0,2)
            .map(word=>Array.from(word)[0]).join("").toUpperCase()}</span>
          <bdi>{session.user.display_name}</bdi><small>{t(session.user.role)}</small>
        </div>
      </header>
      <main id="app-main" tabIndex={-1}>
        <CaseContext.Provider value={publish}>
        {inCase&&id&&period&&<CaseTabs id={id} period={period}/>}
        <WorkspaceSlot.Provider value={slot}>{children}</WorkspaceSlot.Provider>
        </CaseContext.Provider>
      </main>
    </div>
  </div>;
}

function RouteSearch({pages}:{pages:Destination[]}){
  const t=useText();
  const [term,search]=useState("");
  const [open,setOpen]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const {pathname}=useLocation();
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if(event.defaultPrevented||event.altKey||event.metaKey||event.ctrlKey||event.key!=="/"||
        pathname==="/findings"||document.querySelector("dialog[open]")||!input.current?.offsetWidth||
        (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]")))return;
      event.preventDefault();
      input.current.focus();
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[pathname]);
  const matches=pages.filter(([,name])=>t(name).toLowerCase().includes(term.trim().toLowerCase()));
  return <div className="routeSearch" role="search"
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){search("");setOpen(false);}}}
    onKeyDown={e=>{if(e.key==="Escape"){search("");setOpen(false);input.current?.blur();}
      if(e.key==="ArrowDown"&&e.target===input.current)e.currentTarget.querySelector("a")?.focus();
      if(e.key==="Enter"&&e.target===input.current)e.currentTarget.querySelector("a")?.click();}}>
    <Search/>
    <input type="search" aria-label={t("Search pages")} placeholder={t("Search pages")}
      ref={input} value={term} aria-controls={open?"search-pages":undefined}
      onFocus={()=>setOpen(true)} onChange={e=>{search(e.target.value);setOpen(true);}}/>
    {!term&&pathname!=="/findings"&&<kbd>/</kbd>}
    {open&&<div id="search-pages">{matches.length?matches.map(([to,name,Icon])=>
      <Link key={to} to={to}><Icon/>{t(name)}</Link>):<p role="status">{t("No matching pages")}</p>}</div>}
  </div>;
}
