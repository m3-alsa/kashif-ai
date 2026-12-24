import {useEffect,useRef,useState,type ReactNode} from "react";
import {Link,useLocation} from "react-router";
import {Activity,BookOpen,BriefcaseBusiness,ChevronRight,ClipboardList,FileCheck2,FileSearch,FlaskConical,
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

/** Preserve the period in every link. The destination must still authorize the request. */
export function CaseTabs({id,period,active=true}:{id:string;period:string;active?:boolean}){
  const {pathname}=useLocation();
  const suffix="?"+new URLSearchParams({case:id,period});
  return <div className="caseTabs" role="navigation" aria-label="Engagement sections">
    {destinations.slice(0,active?destinations.length:2).map(([path,label,Icon])=>
      <Link key={path} to={path+suffix} aria-current={(pathname==="/monitor"?"/workspace":pathname)===path?"page":undefined}
        data-files={pathname==="/engagements"&&path==="/files"||undefined} data-tasks={pathname==="/engagements"&&path==="/composer"||undefined} data-workspace={pathname==="/engagements"&&path==="/workspace"||undefined}>
        <Icon/>{label}</Link>)}
  </div>;
}

export function ConsoleFrame({session,signOut,children}:{session:Session;signOut:ReactNode;children:ReactNode}){
  const location=useLocation();
  const {pathname,search}=location;
  const query=new URLSearchParams(search);
  const id=query.get("case"),period=query.get("period"),inCase=cases.includes(pathname);
  const manager=session.user.role==="manager";
  const [narrow,collapse]=useState(false);
  const drawer=useRef<HTMLDialogElement>(null);
  const [mobile,open]=useState(false);
  const active=inCase?"/engagements":pathname.startsWith("/integrations")?"/integrations":pathname;
  const work:Destination[]=[["/","Dashboard",LayoutDashboard],["/engagements",manager?"Clients & engagements":"My engagements",BriefcaseBusiness],["/followups","Follow-ups",ClipboardList]];
  const resources:Destination[]=[["/integrations","File readers",FileSearch],["/dictionary","Dictionary",Library],["/knowledge","Knowledge",Database]];
  const admin:Destination[]=[["/components","Components",Activity],["/accounts","Accounts",Users],["/audit","Audit log",ShieldCheck]];
  const title=pathname==="/engagements"?"Engagements":pathname==="/monitor"?"Task monitor":pathname==="/composer"&&query.get("task")==="new"?"New task":
    [...work,...resources,...admin,...destinations].find(([path])=>path===(inCase?pathname:active))?.[1]??"Account";
  useEffect(()=>{
    document.title=title+" · kashif AI";
    drawer.current?.close();
    open(false);
  },[location.key,title]);
  useEffect(()=>{
    const media=matchMedia("(min-width: 761px)");
    const close=()=>{if(media.matches)drawer.current?.close();};
    media.addEventListener("change",close);
    return ()=>media.removeEventListener("change",close);
  },[]);
  function group(label:string,links:Destination[]){
    return <><h3>{label}</h3>{links.map(([to,name,Icon])=>
      <Link key={to} to={to} aria-label={name} title={name} aria-current={active===to?"page":undefined}><Icon/><span>{name}</span></Link>)}</>;
  }
  const menu=(compact:boolean)=><>
    <div className="appBrand"><Link to="/" aria-label="kashif AI home"><img src="/logo.png" alt="kashif AI"/><img className="appMark" src="/mark.png" alt=""/></Link>
      {compact&&<button className="icon" aria-label="Close navigation" onClick={()=>drawer.current?.close()}><X/></button>}</div>
    <nav data-app-nav aria-label="Platform">
      {group("Workspace",work)}
      {group("Resources",resources)}
      {manager&&group("Administration",admin)}
      {manager&&<a href="/api/v1/schema" title="API schema" aria-label="API schema"><BookOpen/><span>API schema</span></a>}
      <h3>Training</h3>
      <Link to="/sample" state={{returnTo:pathname+search}} title="Sample workspace" aria-label="Sample workspace"><FlaskConical/><span>Sample workspace</span></Link>
    </nav>
    <div className="appTools">
      <Link to="/password" title="Change password"><KeyRound/><span>Change password</span></Link>
      {signOut}
    </div>
  </>;
  return <div className={"appFrame"+(narrow?" appCompact":"")}>
    <a className="skip" href="#app-main">Skip to content</a>
    <aside className="appSide">{menu(false)}</aside>
    <dialog className="appDrawer" ref={drawer} aria-label="Mobile navigation" onClose={()=>open(false)}>
      {mobile&&menu(true)}
    </dialog>
    <div className="appBody">
      <header className="appBar">
        <button className="icon appToggle" aria-label="Toggle sidebar" aria-expanded={!narrow} onClick={()=>collapse(!narrow)}>
          {narrow?<PanelLeftOpen/>:<PanelLeftClose/>}</button>
        <button className="icon" data-open-nav aria-label="Open navigation" aria-expanded={mobile} onClick={()=>{open(true);drawer.current?.showModal();}}><Menu/></button>
        <div className="appPath">
          {pathname!=="/"&&<><Link to="/">Home</Link><ChevronRight/></>}
          {inCase&&id&&period&&<><Link to={"/engagements?"+new URLSearchParams({case:id,period})}>Engagement</Link><ChevronRight/></>}
          <b>{title}</b>
        </div>
        <Inbox session={session}/>
        <div className="accountBadge"><bdi>{session.user.display_name}</bdi><small>{session.user.role}</small></div>
      </header>
      <main id="app-main" tabIndex={-1}>
        {inCase&&id&&period&&<CaseTabs id={id} period={period}/>}
        {children}
      </main>
    </div>
  </div>;
}
