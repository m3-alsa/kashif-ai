import {useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Boxes,FileCode2,FileJson2,LockKeyhole,PanelRightOpen,ShieldCheck,SlidersHorizontal,Radar,FileSignature,Terminal,Layers,Plus} from "lucide-react";
import type {Session} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {base,packages} from "../readers/library";
import {EvidenceReview} from "./EvidenceReview";
import "./scan.css";

import {scanViews as views} from "./labels";
const tools=["nmap","nuclei"] as const;
type Tool=typeof tools[number];
const names={nmap:"Nmap",nuclei:"Nuclei"};
const panels:Record<Tool,string[]>={
  nmap:["profile","scan","discovery","ports","isolation"],
  nuclei:["profile","templates","isolation"]
};
const titles:Record<string,string>={profile:"Profile overview",scan:"Scan details",discovery:"Discovery",
  ports:"Ports and speed",isolation:"Isolation",templates:"Template bundle"};
const descriptions:Record<string,string>={
  profile:"Reader revisions describe how to interpret an existing file. They do not authorize collection.",
  scan:"The original file and its observation window are recorded separately from receipt time.",
  discovery:"An imported host status alone does not confirm that the host responded.",
  ports:"Reported service information is evidence, not a confirmed vulnerability.",
  isolation:"Saved files are read in isolation. No scan runtime is connected.",
  templates:"A template identifier in a file does not establish which bundle or version was used."
};

function Profiles({engines}:{engines:boolean}){
  const t=useText();
  const [tool,select]=useState<Tool>("nmap");
  const [panel,show]=useState("profile");
  const [json,format]=useState(false);
  const [drafts,edit]=useState({nmap:{name:"Nmap · XML",description:""},nuclei:{name:"Nuclei · JSONL",description:""}});
  const draft=drafts[tool];
  const update=(next:typeof draft)=>edit({...drafts,[tool]:next});
  if(engines)return <div className="scanEngines" data-engines="">
    {tools.map(key=><section key={key} className="box">
      <div className="scanLine"><h2><Boxes/>{names[key]}</h2><span className="scanBadge">{t("No engine connected")}</span></div>
      <dl className="scanFacts">{["Engine version","Image fingerprint","Resource limits","Network policy"].map(name=>
        <div key={name}><dt>{t(name)}</dt><dd>{t("Not configured")}</dd></div>)}</dl>
      <div className="scanTerminal" dir="ltr">{names[key]} · {packages[key].reader_release}</div>
      <div className="scanLine"><Link to={base(key)}>{t("Open file readers")}</Link><button disabled>{t("Check health")}</button></div>
    </section>)}
    <section className="box scanPacks"><div className="scanLine"><h2><Layers/>{t("Nuclei template governance")}</h2>
      <button disabled>{t("Sync templates")}</button></div>
      <p>{t(descriptions.templates)}</p><p>{t("No verified template bundles.")}</p>
    </section>
  </div>;
  return <div className="scanGrid">
    <aside className="box scanLibrary">
      <h2>{t("Profile drafts")} <small>2</small></h2>
      <small>{t("Preview only. Drafts are cleared on leaving this editor.")}</small>
      {tools.map(key=>{
        const Icon=key==="nmap"?FileCode2:FileJson2;
        return <button key={key} data-tool={key} aria-pressed={tool===key}
          onClick={()=>{select(key);show("profile");}}>
          <Icon/><span><bdi>{drafts[key].name||names[key]}</bdi><small>{names[key]} · {t("Draft")}</small></span>
        </button>;
      })}
    </aside>
    <div className="scanSections" data-profile-sheet="">
      <section className="box">
        <div className="scanLine"><h2><Terminal/>{t("Read-only preview")}</h2><div className="scanSwitch">
          <button data-format="text" aria-pressed={!json} onClick={()=>format(false)}>{t("Summary")}</button>
          <button data-format="json" aria-pressed={json} onClick={()=>format(true)}>JSON</button>
        </div></div>
        <pre data-spec="" className="scanTerminal" dir="ltr">{json?
          JSON.stringify({name:draft.name,description:draft.description,reader:packages[tool].reader_release,execution:false},null,2):
          names[tool]+"   /   "+packages[tool].format.toUpperCase()+"   /   "+t("Execution unavailable")}</pre>
      </section>
      <section className="box">
        <div className="scanTabs">{panels[tool].map(key=>
          <button key={key} data-panel={key} aria-pressed={panel===key} onClick={()=>show(key)}>{t(titles[key])}</button>)}</div>
        {panel==="profile"&&<>
          <div className="scanFields"><label>{t("Profile name")}<input maxLength={80} value={draft.name}
            onChange={e=>update({...draft,name:e.target.value})}/></label>
            <label>{t("Tool")}<select value={tool} onChange={e=>select(e.target.value as Tool)}>
              {tools.map(name=><option key={name} value={name}>{names[name]}</option>)}</select></label></div>
          <label>{t("Profile description")}<textarea maxLength={400} rows={3} value={draft.description}
            onChange={e=>update({...draft,description:e.target.value})}/></label>
        </>}
        <div className="scanNote"><h3>{t(titles[panel])}</h3><p>{t(descriptions[panel])}</p></div>
        <div className="scanLine"><button onClick={()=>{update({name:"",description:""});show("profile");}}><Plus/>{t("Clear draft")}</button>
          <button className="primary" disabled>{t("Publish scan profile")}</button></div>
      <div className="scanFoot"><span>{t("File reader version")} · <bdi>{packages[tool].reader_release}</bdi></span>
        <Link to={base(tool)}><PanelRightOpen/>{t("Open file readers")}</Link></div>
      </section>
    </div>
  </div>;
}

export function ScanTools({session}:{session:Session}){
  const t=useText(), role=session.user.role;
  const [params,change]=useSearchParams();
  const choices=views[role];
  const view=(choices.find(([id])=>id===params.get("view"))??choices[0])[0];
  const Icon={manager:SlidersHorizontal,analyst:Radar,reviewer:FileSignature}[role];
  return <section className="scanTools" data-scan-tools={role}>
    <div className="scanLine"><h1><ShieldCheck/>{t("Scan tools")}</h1>
      <span className="scanBadge"><LockKeyhole/>{t("Execution unavailable")}</span></div>
    <div className="scanBanner"><Icon/><div><h2>{t(choices.find(([id])=>id===view)![1])}</h2>
      <p>{t("Review saved files and their origin. These screens cannot start a scan.")}</p></div>
      <strong>{t(role)}</strong></div>
    <nav className="scanTabs" aria-label={t("Scan tools")}>{choices.map(([id,title])=>
      <button key={id} data-view={id} aria-pressed={view===id} onClick={()=>change({view:id})}>{t(title)}</button>)}</nav>
    {role==="manager"?<Profiles engines={view==="engines"}/>:<EvidenceReview session={session} view={view}/>}
  </section>;
}
