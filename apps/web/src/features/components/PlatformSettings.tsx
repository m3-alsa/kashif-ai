import {SectionTitle} from "../SectionTitle";
import {useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowLeft,CalendarClock,ChevronRight,DatabaseBackup,Users,ShieldCheck,BookOpen,RefreshCw,Settings2,Clock3} from "lucide-react";
import type {Component,Session,SettingsView,ComponentImpactPage} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {api} from "../access/api";
import {useResult} from "../findings/data";
import {pages} from "../readers/library";
import {Policy} from "./Detail";
import {nameOf,Status} from "./Status";
import {McpPanel} from "./McpPanel";
import "./settings.css";

const links=[
  ["/accounts","Employees",Users],["/storage?tab=Schedules","Schedules",CalendarClock],
  ["/storage?tab=Retention","Retention",DatabaseBackup],["/knowledge?tab=Deadlines","Deadlines",Clock3],
  ["/dictionary","Dictionary",BookOpen],["/audit","Audit log",ShieldCheck]
] as const;

export function PlatformSettings({session}:{session:Session}){
  const t=useText();
  // Never mount the settings loader for a role without administrative access.
  if(session.user.role!=="manager")return <p data-settings-denied role="alert">{t("Manager access required.")}</p>;
  return <ManagerSettings key={session.period_id} period={session.period_id}/>;
}

function ManagerSettings({period}:{period:string}){
  const t=useText();
  const [params]=useSearchParams();
  const selected=params.get("component");
  const [revision,reload]=useState(0);
  const [search,filter]=useState("");
  const [saved,confirm]=useState<string>();
  const {value,failed}=useResult(JSON.stringify([selected,revision]),async signal=>{
    const rows=(await pages<Component>("components")).filter(r=>r.reader_id||r.kind==="local_model");
    const row=rows.find(r=>r.id===selected);
    if(!row||signal.aborted)return {rows};
    const base="components/"+row.id;
    const [settings,impact]=await Promise.all([
      api<SettingsView>(base+"/settings",{period}),
      api<ComponentImpactPage>(base+"/impact?limit=10",{period})
    ]);
    return {rows,detail:{row,settings,total:impact.total}};
  });
  function matches(row:Component){
    return [row.reader_name,t(nameOf(row)),row.source,row.release].join(" ").toLowerCase().includes(search.trim().toLowerCase());
  }
  const detail=value?.detail;
  const retry=<button onClick={()=>reload(n=>n+1)}><RefreshCw/>{t("Refresh")}</button>;
  return <section className="cp settingsDesk" data-platform-settings>
    <header className="cpLine">
      <div><SectionTitle area="settings">{t("Platform settings")}</SectionTitle><small>{t("Shared policies apply across the platform. Display settings are local to this browser.")}</small></div>
      {selected?<Link to="/settings"><ArrowLeft/>{t("Platform settings")}</Link>:retry}
    </header>
    {saved===selected&&<strong role="status" data-platform-saved>{t("Policy saved.")}</strong>}
    {failed?<div role="alert">{t("Settings unavailable.")} {selected&&retry}</div>:
      !value?<p role="status">{t("Loading components…")}</p>:
      selected&&!detail?<p role="alert">{t("Component unavailable.")}</p>:
      detail?<div className="settingsGrid">
        <aside className="box">
          <h2><Settings2/>{detail.row.reader_name??t(nameOf(detail.row))}</h2>
          <Status row={detail.row}/>
          <bdi>{detail.row.release}</bdi>
          <span>{t("Linked operations ·")} {detail.total}</span>
          <Link to={"/components?id="+encodeURIComponent(detail.row.id)}>{t("Recent policy changes")}<ChevronRight/></Link>
        </aside>
        {detail.row.version!==detail.settings.version?<div role="alert">{t("The policy changed. Reload to see its current version.")} {retry}</div>:
          <Policy row={detail.row} settings={detail.settings} period={period} total={detail.total}
            saved={()=>{confirm(detail.row.id);reload(n=>n+1);}}/>}
      </div>:<div className="settingsGrid" data-settings-index>
        <section className="box">
          <h2>{t("Administration")}</h2>
          {links.map(([to,title,Icon])=><Link key={to} to={to}><Icon/>{t(title)}<ChevronRight/></Link>)}
        </section>
        <section className="box">
          <h2>{t("Readers and local model")}</h2>
          <input className="batchFilter" type="search" aria-label={t("Search components")} placeholder={t("Search components")}
            value={search} onChange={e=>filter(e.target.value)}/>
          {!value.rows.some(matches)&&<p>{t("No matching components.")}</p>}
          {value.rows.filter(matches).map(row=><Link data-setting-id={row.id} key={row.id} to={"?component="+encodeURIComponent(row.id)} onClick={()=>confirm(undefined)}>
            <Settings2/><span>{row.reader_name??t(nameOf(row))}<small>{row.active?t("Enabled"):t("Disabled")} · v{row.version}</small></span>
            <Status row={row}/><ChevronRight/>
          </Link>)}
          <Link to="/components">{t("All components")}<ChevronRight/></Link>
        </section>
      </div>}
    {!selected&&value&&<McpPanel period={period}/>}
  </section>;
}
