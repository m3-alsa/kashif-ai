import {KashifLogo} from "../../Brand";
import {ClientCard} from "./WorkspacePanel";
import {Language,useText,useTheme,setTheme} from "../../locale";
import { useEffect, useState, useRef, useContext, createContext, type ReactNode } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { Activity, Bell, Bookmark, Building2, Check, ChevronDown, ChevronRight, CircleDot,
  FileStack, FlaskConical, LayoutDashboard, Menu, Moon, PanelLeft, RefreshCw, Server,
  Settings2, ShieldAlert, Sun, X, type LucideIcon } from "lucide-react";
import { Navigation } from "./Navigation";
import { useReadiness } from "../../Readiness";
import { assets, base, findings, list } from "./sample";

type Preferences = {dark:boolean; compact:boolean; collapsed:boolean; hidden:string[]};
type Session = {
  hidden:string[];
  hide:(columns:string[])=>void;
  bookmarks:string[];
  bookmark:(id:string)=>void;
  query:string;
  search:(value:string)=>void;
};
const SessionContext = createContext<Session | null>(null);
export function useWorkspace() {
  const value = useContext(SessionContext);
  if (!value) throw Error("Missing workspace");
  return value;
}

const prefKey = "kashif.sample.analyst.appearance";
function preferences(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem(prefKey) ?? "{}");
    const hidden = Array.isArray(p.hidden) ? p.hidden.filter((v:unknown)=>typeof v==="string") : [];
    return {dark:p.dark === true, compact:p.compact === true, collapsed:p.collapsed === true, hidden};
  } catch {
    return {dark:false,compact:false,collapsed:false,hidden:[]};
  }
}

function Connection({status, checkedAt, refresh}:ReturnType<typeof useReadiness>) {
  const t=useText();
  const label = {ready:"Connected", checking:"Checking", unavailable:"Unavailable"}[status];
  return <div className="connection">
    <Link to="/readiness" title={"API · " + t(label)} aria-label={"API · " + t(label)}>
      <i className={label}/><span>API {t(label).toLowerCase()}<small>{t("Checked")} {checkedAt || "—"}</small></span>
    </Link>
    <button className="icon" aria-label={t("Refresh API status")} onClick={refresh}><RefreshCw/></button>
  </div>;
}

export function Popover({trigger, children, label, className="", active=false}:{
  trigger: ReactNode; children: ReactNode; label:string; className?:string; active?:boolean
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const {pathname} = useLocation();
  useEffect(() => show(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) show(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  },[open]);
  return <div className="pop" ref={ref} onKeyDown={e => {
    if (e.key === "Escape") {show(false); ref.current?.querySelector("button")?.focus();}
  }}>
    <button className={className + (active ? " enabled" : "")} aria-label={label} aria-expanded={open}
      title={label} onClick={()=>show(!open)}>{trigger}</button>
    {open && <div className="popBody" onClick={e=>{
      if ((e.target as Element).closest("a")) show(false);
    }}>{children}</div>}
  </div>;
}

const pending = findings.filter(f=>f.status==="In review");
export function Workspace() {
  const t=useText();
  const [prefs, change] = useState(preferences);
  const theme=useTheme();
  const dark=theme==="default"?prefs.dark:theme==="dark";
  const changeTheme=()=>setTheme(dark?"light":"dark");
  const api = useReadiness();
  const [bookmarks, mark] = useState(["F-035", "F-028", "F-014"]);
  const [query, search] = useState("");
  const [mobile, setMobile] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const {pathname, search: params} = location;
  const view = new URLSearchParams(params).get("view");
  const [origin]=useState(()=>{
    const from=location.state?.returnTo;
    return typeof from==="string" && /^\/(?:engagements|components|integrations|dictionary|audit|accounts|composer|monitor|workspace|files)?(?:\?|$)/.test(from)?from:"/";
  });
  const section = pathname === "/sample" ? "findings" : pathname.split("/")[4] || "overview";
  const saved = view === "saved" && section === "findings";
  const review = view === "review" && section === "findings";
  const check = pathname === "/readiness";
  const title = check ? "System readiness" : saved ? "Bookmarked" : review ? "In review" :
    section[0].toUpperCase() + section.slice(1);
  useEffect(() => {
    try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch { /* memory-only */ }
  },[prefs]);
  useEffect(() => { setMobile(false); }, [location.key]);
  useEffect(() => {
    if (mobile) drawer.current?.showModal();
    else drawer.current?.close();
  }, [mobile]);
  function toggle(key:Exclude<keyof Preferences,"hidden">) { change(p => ({...p, [key]:!p[key]})); }
  function hide(hidden:string[]) { change(p => ({...p, hidden})); }
  function bookmark(id:string) { mark(before=>before.includes(id) ? before.filter(i=>i!==id) : [...before,id]); }
  function nav(label:string, url:string, Icon:LucideIcon, selected:boolean, count?:number) {
    return <Link to={url} title={t(label)} aria-label={t(label)} aria-current={selected ? "page" : undefined}>
      <Icon/><span>{t(label)}</span>{count !== undefined && <small>{count}</small>}</Link>;
  }
  function sidebar(isMobile:boolean) {
    return <>
      <div className="brand"><Link to={list} aria-label={t("kashif AI findings")}>
        <KashifLogo collapsed={prefs.collapsed && !isMobile} subtitle={t("Network Security Assessment")}/>
      </Link>{isMobile && <button className="icon" aria-label={t("Close navigation")} onClick={()=>setMobile(false)}><X/></button>}</div>
      <nav aria-label={t("Analyst")}>
        <ClientCard to={base} client={t("Cedar Trading")} label={t("Engagement 142")}/>
        <h3>{t("Workspace")}</h3>
        {nav("Overview",base,LayoutDashboard,pathname===base)}
        {nav("Findings",list,ShieldAlert,section==="findings"&&!saved&&!review,findings.length)}
        {nav("Assets",base+"/assets",Server,section==="assets",assets.length)}
        {nav("Evidence",base+"/evidence",FileStack,section==="evidence")}
        <h3>{t("Quick views")}</h3>
        {nav("Bookmarked",list+"?view=saved",Bookmark,saved,bookmarks.length)}
        {nav("In review",list+"?view=review",CircleDot,review,pending.length)}
      </nav>
      <div className="bottom">
        {nav("Back to platform",origin,Building2,false)}
        <a href="/design.html"><Activity/><span>{t("Design preview")}</span></a>
        {nav("System readiness","/readiness",Activity,check)}
        <Connection {...api}/>
      </div>
    </>;
  }
  return <SessionContext.Provider value={{bookmarks,bookmark,query,search,hidden:prefs.hidden,hide}}>
    <div data-sample-shell="" className={[dark?"dark":"light",prefs.compact?"compact":"",prefs.collapsed?"collapsed":""].join(" ")}>
      <Navigation>
        <a href="#content" className="skip">{t("Skip to content")}</a>
        <aside className="rail">{sidebar(false)}</aside>
        <dialog ref={drawer} className="mobileMenu" aria-label={t("Workspace navigation")} onCancel={()=>setMobile(false)}>
          {mobile && sidebar(true)}
        </dialog>
        <div className="body" id="content" tabIndex={-1}>
          <header>
            <button className="icon desktop" aria-label={t("Toggle sidebar")} aria-expanded={!prefs.collapsed}
              onClick={()=>toggle("collapsed")}><PanelLeft/></button>
            <button className="icon mobile" aria-label={t("Open navigation")} onClick={()=>setMobile(true)}><Menu/></button>
            <div className="crumbs">
              {!check && <><Link to={base}>{t("Cedar Trading")}</Link><ChevronRight/></>}
              <strong>{t(title)}</strong>
            </div>
            <Language/>
            {!check&&<Link data-leave-sample className="trainingExit" to={origin}><FlaskConical/> {t("Exit sample")}</Link>}
            <button data-theme-toggle className="icon" title={t("Switch theme")} aria-label={t("Switch theme")} onClick={changeTheme}>
              {dark ? <Sun/> : <Moon/>}</button>
            <Popover className="icon" label={t("Notifications")} trigger={<><Bell/><i className="alertDot"/></>}>
              <strong>{t("Sample notifications")}</strong>
              <Link to={list+"?view=review"}>{pending.length} {t("findings awaiting review")}</Link>
              <Link to={base+"/evidence"}>{t("Evidence records available")}</Link>
            </Popover>
            <Popover className="profile" label={t("Analyst preferences")} trigger={<>
              <b>SA</b><span>{t("Samir Ali")}<small>{t("Analyst")}</small></span><ChevronDown/></>}>
              <strong><Settings2/> {t("Appearance")}</strong>
              <label><input type="checkbox" checked={dark} onChange={changeTheme}/> {t("Dark mode")}</label>
              <label><input type="checkbox" checked={prefs.compact} onChange={()=>toggle("compact")}/> {t("Compact rows")}</label>
              <div className="muted"><Check/> {t("Local sample profile")}</div>
            </Popover>
          </header>
          <Outlet context={api}/>
        </div>
      </Navigation>
    </div>
  </SessionContext.Provider>;
}
