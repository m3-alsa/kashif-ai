import {Paged} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {useText,formatCount} from "../../locale";
import {useEffect,useState} from "react";
import {Link,useLocation,useNavigate,useParams,useSearchParams} from "react-router";
import {Activity,ArrowRight,ChevronLeft,Copy,FileCode2,FileJson2,History,LibraryBig,Plus,RefreshCw,ShieldCheck,Upload} from "lucide-react";
import {nativeSources,readerSources,isSource,isMapped,isColumn,base,compatible,label,link,load,sources,time,type Library,type Profile,type Reader,type Session,type Source} from "./library";
import {Confirm,Editor,Sample,type DialogAction} from "./Editor";
import "./readers.css";
import {ReaderKit,SampleLink,exportSettings} from "./Kit";
import {ReaderChecks} from "./ReaderChecks";
import {Proposals} from "./Proposals";

function Cards({readers,manager}:{readers:Reader[];manager:boolean}) {
  const t=useText();
  return <section data-library>
    <div className="heading"><div><SectionTitle area="readers">{t("File readers")}</SectionTitle><p>{t("Reading profiles for saved evidence files")}</p></div>
      <span className="readOnly"><ShieldCheck/>{t("Reading only")}</span></div>
    <ReaderKit manager={manager}/>
    <div className="readerCards">{readerSources.map(source=>{
      const info=sources[source], rows=readers.filter(r=>r.source===source);
      const Icon=source==="nmap"?FileCode2:FileJson2;
      return <Link key={source} className={"box readerCard "+source} to={base(source)}>
        <div className="rLine"><span className="formatIcon"><Icon/></span><strong>{info.format}</strong></div>
        <div><h2>{t(info.name)}</h2><h3>{t(info.title)}</h3></div>
        <p>{t(info.description)}</p>
        <div className="rLine"><span>{rows.length?rows.filter(r=>r.active).length+" "+t("of")+" "+rows.length+" "+t("enabled"):t("No readers registered")}</span>
          <strong>{t("Open library")} <ArrowRight/></strong></div>
      </Link>;
    })}</div>
  </section>;
}

function Health({reader:r}:{reader:Reader}){
  const t=useText();
  return <div className="readerHealth">
    <span><Activity/> {r.active?t("Enabled"):t("Disabled")}</span>
    <span>{t("Health ·")} {r.health.stale?t("Unknown"):t(label(r.health.readiness))}{r.health.stale&&r.health.measured_at?t(" (last ")+t(label(r.health.readiness))+t(", stale)"):""}</span>
    <span>{t(time(r.health.measured_at))}</span>
    {r.health.current_release&&<span>{t("Release")} {r.health.current_release}</span>}
  </div>;
}

function Compare({row,other}:{row:Profile;other?:Profile}){
  const t=useText();
  const value=(p:Profile,key:string)=>p.defaults.find(x=>x.key===key)?.value??"—";
  const access=(p:Profile,key:string)=>p.allowed_changes.includes(key)?"editable":"locked";
  const items:[string,(p:Profile)=>string][]=[
    ["Format",p=>p.format.toUpperCase()],["Contract",p=>String(p.contract_version)],["Release",p=>p.reader_release],
    ["Max bytes",p=>formatCount(p.input_spec.max_bytes)],
    ["Required",p=>p.input_spec.required_fields.join(", ")],["Attachments",p=>p.input_spec.roles.map(role=>t(role)).join(", ")],
  ];
  const keys=new Set([...row.defaults,...(other?.defaults??[])].map(x=>x.key));
  for(const key of keys)items.push([label(key),p=>(isColumn(key)||p.reader_release.startsWith("mapped-")||p.reader_release.startsWith("installed-")?
    value(p,key):t(label(value(p,key))))+" · "+t(access(p,key))]);
  const [only,filter]=useState(false);
  const differences=items.filter(([,read])=>other&&read(row)!==read(other));
  return <>{other&&<div className="revisionFilter">
    <button type="button" aria-pressed={only} onClick={()=>filter(!only)}>{t("Changed settings only")} · {differences.length}</button>
    {!differences.length&&<small>{t("No settings changed")}</small>}
  </div>}
  <section className={"rCompare"+(other?" paired":"")}>
    <div><strong>{t("Setting")}</strong>{other&&<strong>{t("Before ·")} {other.revision}</strong>}<strong>{other?t("After"):t("Revision")} · {row.revision}</strong></div>
    {(only&&other?differences:items).map(([title,read])=>{
      const changed=other&&read(row)!==read(other);
      return <div key={title} className={changed?"changed":""}>
        <strong>{t(title)}{changed&&<small>{t("Changed")}</small>}</strong>
        {other&&<span>{changed?<del>{read(other)}</del>:read(other)}</span>}<span>{changed?<ins>{read(row)}</ins>:read(row)}</span>
      </div>;
    })}
  </section></>;
}

function Review({source,reader,row,versions,manage,ask}:{source:Source;reader:Reader;row:Profile;versions:Profile[];
  manage:boolean;ask:(a:DialogAction)=>void}){
  const t=useText();
  const draft=row.state==="draft", published=row.state==="published";
  const alternatives=versions.filter(v=>v.id!==row.id&&v.state!=="draft");
  const [against,compare]=useState(alternatives.find(v=>v.state==="published")?.id??"");
  const other=alternatives.find(v=>v.id===against);
  const ok=compatible(source,row);
  const exported=manage&&row.state!=="revoked"?exportSettings(source,row):undefined;
  return <article className="box revisionReview" data-profile-state={row.state}>
    <div className="rLine">
      <h2>{t("Revision")} {row.revision} <span className={"rBadge "+row.state}>{t(label(row.state))}</span></h2>
      {exported&&<a className="button" data-export-profile download={reader.code+"-r"+row.revision+".json"}
        href={"data:application/json;charset=utf-8,"+encodeURIComponent(exported)}>{t("Export settings")}</a>}
      {manage&&draft&&<Link className="button" data-edit-profile to={link(source,reader.id,row.id,"edit")}>{t("Edit draft")}</Link>}
      {manage&&(published||row.state==="retired")&&!versions.some(v=>v.state==="draft")&&
        <Link className="button" data-derive to={link(source,reader.id,row.id,"derive")}><Copy/>{t("Derive draft")}</Link>}
    </div>
    <p data-compatible={ok}>{ok?t("Settings match the local contract."):t("Incompatible settings. Review the draft.")}</p>
    {row.published_at&&<p>{t("Published")} {time(row.published_at)}{row.reason&&manage?" · "+row.reason:""}</p>}
    {manage&&alternatives.length>0&&<label className="rLine">{t("Compare with")}
      <select value={against} onChange={e=>compare(e.target.value)}><option value="">{t("No comparison")}</option>
        {alternatives.map(v=><option key={v.id} value={v.id}>{t("Revision")} {v.revision} · {t(label(v.state))}</option>)}</select></label>}
    <Compare row={row} other={other}/>
    {manage&&draft&&<>
      <Sample source={source} value={row}/>
      <p>{t("Publishing keeps existing references on their original revisions.")}</p>
    </>}
    {manage&&<div className="actions">
      {draft&&<button data-transition="published" disabled={!ok} className="primary" onClick={()=>ask("published")}>{t("Publish revision")}</button>}
      {published&&<button data-transition="retired" onClick={()=>ask("retired")}>{t("Retire revision")}</button>}
      {(published||row.state==="retired")&&<button data-transition="revoked" className="danger" onClick={()=>ask("revoked")}>{t("Revoke trust")}</button>}
    </div>}
  </article>;
}

export function ReadingLibrary({session}:{session:Session}){
  const t=useText();
  const {source:route}=useParams();
  const source=isSource(route)?route:undefined;
  const [params]=useSearchParams();
  const {key,state}=useLocation();
  const navigate=useNavigate();
  const readerId=params.get("reader"),id=params.get("revision"),view=params.get("view");
  // Never mount a form from a previous location while the requested revision loads.
  const [snapshot,set]=useState<{key:string;data:Library}>();
  const data=snapshot?.key===key?snapshot.data:undefined;
  const [failed,fail]=useState(false);
  const [query,filter]=useState("");
  const [availability,setAvailability]=useState(""),[revisionState,setRevisionState]=useState("");
  const [action,ask]=useState<DialogAction>();
  const [reload,refresh]=useState(0);
  const [target,open]=useState<string>();
  const manager=session.user.role==="manager";
  const access=manager?undefined:session;
  // Unmount the saved form before navigating so the unsaved guard only blocks real exits.
  useEffect(()=>{if(target){open(undefined);navigate(target,{replace:!!view});}},[target,navigate,view]);
  useEffect(()=>{
    let stale=false;
    set(undefined);fail(false);ask(undefined);
    void load(source,readerId,id).then(data=>{if(!stale)set({key,data});}).catch(()=>{if(!stale)fail(true);});
    return ()=>{stale=true;};
  },[source,readerId,id,key,reload,access]);

  if(failed)return <div className="box"><p role="alert">{t("Revision unavailable or changed. Reload the library.")}</p>
    <Link to="/integrations">{t("File readers")}</Link></div>;
  if(!data)return <p role="status">{t("Loading reading profiles…")}</p>;
  if(!source)return <section className="readerUI"><Cards readers={data.readers} manager={manager}/></section>;
  const info=sources[source],{reader,selected,versions}=data;
  const editor=manager&&reader&&((view==="new"&&!versions.some(v=>v.state==="draft"))||
    (view==="derive"&&selected&&["published","retired"].includes(selected.state))||
    (view==="edit"&&selected?.state==="draft"));
  const matches=(text:string)=>text.toLowerCase().includes(query.toLowerCase().trim());
  const draft=versions.find(v=>v.state==="draft");
  const all=data.readers.filter(r=>r.source===source&&(!availability||r.active===(availability==="enabled")));
  function saved(ref:string){
    set(undefined);ask(undefined);filter("");
    if(action==="registerNative")open(link(source!,ref));
    else if(action==="register")open(link(source!,ref,undefined,"new"));
    else if(action==="toggle")refresh(v=>v+1);
    else if(reader)open(link(source!,reader.id,ref));
  }
  return <section className={"readerUI "+source}>
    <Link className="rBack" to="/integrations"><ChevronLeft/>{t("File readers")}</Link>
    <div className="heading">
      <div><SectionTitle area="readers">{t(info.name)} · {isMapped(source)?info.format:t(info.title)}</SectionTitle>
        <p>{isMapped(source)?t(info.description):t((manager?"Configure how analysts read ":"Reading settings for ")+info.format+" results")}</p></div>
      {!editor&&<div className="actions">
        <button aria-label={t("Refresh library")} onClick={()=>refresh(v=>v+1)}><RefreshCw/></button>
        {manager&&nativeSources.some(key=>key===source)&&!data.readers.some(r=>r.source===source)&&
          <button className="primary" data-register-native onClick={()=>ask("registerNative")}><ShieldCheck/>{t("Register and publish defaults")}</button>}
        {manager&&<button data-register onClick={()=>ask("register")}><Plus/>{t("Register reader")}</button>}
      </div>}
    </div>
    {!editor&&isMapped(source)&&source!=="mapped_installed"&&session.user.role!=="reviewer"&&
      <Proposals key={source+session.period_id} session={session} source={source} refresh={()=>refresh(v=>v+1)}/>}
    <div className="rGrid">
      <aside className="box rList">
        <h2><LibraryBig/>{t("Readers")}</h2>
        <label>{t("Reader status")}<select data-filter-reader value={availability} onChange={e=>setAvailability(e.target.value)}>
          <option value="">{t("All states")}</option><option value="enabled">{t("Enabled")}</option>
          <option value="disabled">{t("Disabled")}</option></select></label>
        <input type="search" aria-label={t("Search readers and revisions")} placeholder={t("Name, code or revision")} value={query} onChange={e=>filter(e.target.value)}/>
        <Paged rows={all.filter(r=>matches(r.name+" "+r.code))} selected={reader?.id}>{pageRows=>pageRows.map(r=>
          <Link key={r.id} to={link(source,r.id)} aria-current={r.id===reader?.id?"page":undefined}>
            <strong><bdi>{r.name}</bdi></strong><small>{r.code&&<><bdi>{r.code}</bdi> · </>}{r.active?t("Enabled"):t("Disabled")}</small>
          </Link>)}</Paged>
        {reader&&<><h2><History/>{t("Revisions")}</h2>
          <label>{t("Revision status")}<select data-filter-revision value={revisionState} onChange={e=>setRevisionState(e.target.value)}>
            <option value="">{t("All states")}</option>
            {["draft","published","retired","revoked"].map(state=><option key={state} value={state}>{t(label(state))}</option>)}
          </select></label>
          <Paged rows={versions.filter(v=>(!revisionState||v.state===revisionState)&&matches([
            t("Revision"),v.revision,t(label(v.state)),"revision",v.revision,v.state,
            v.reader_release,reader.name,reader.code,v.defaults.find(o=>o.key==="tool")?.value
          ].join(" ")))} selected={selected?.id}>{pageRows=>pageRows.map(v=>
            <Link key={v.id} data-revision to={link(source,reader.id,v.id)} aria-current={v.id===selected?.id&&!editor?"page":undefined}>
              <strong>{t("Revision")} {v.revision}</strong><span className={"rBadge "+v.state}>{t(label(v.state))}</span>
            </Link>)}</Paged></>}
      </aside>
      <div className="rBody">
        {!reader?<section className="box"><h2>{t("No readers yet")}</h2><p>{manager?t("Register a reader first. Then import a Kashif ")+source+t(".json profile (up to 64 KiB) or use the built-in settings."):t("No reader is available for this format.")}</p></section>:<>
          <section className="box rOverview">
            <div className="rLine"><h2><bdi>{reader.name}</bdi></h2>
              {manager&&!editor&&<div className="actions">
                <button onClick={()=>ask("toggle")}>{reader.active?t("Disable"):t("Enable")}</button>
                {!draft&&<Link className="button primary" data-new-profile to={link(source,reader.id,undefined,"new")}><Plus/>{t("New draft")}</Link>}
              </div>}
            </div>
            <Health reader={reader}/>
            {manager&&!editor&&<ReaderChecks key={reader.id} reader={reader.id}/>}
            {!editor&&(manager?<div className="kitTools profileEntry">
              <div><strong>{t("Reader settings ·")} {source}{t(".json · up to 64 KiB")}</strong>
                <small>{t("Use the Kashif template below.")} {isMapped(source)?t("Evidence files"):source==="csv"?t("CSV reports"):source==="nmap"?t("Zenmap profiles and XML reports"):t("Nuclei YAML templates and JSONL reports")} {t("are not accepted here.")}</small></div>
              <Link className="button primary" data-import-profile state={{focusImport:true}}
                to={link(source,reader.id,draft?.id,draft?"edit":"new")}><Upload/>{t("Import profile JSON")}</Link>
              <SampleLink source={source} profile/>
              <small>{draft?t("Opens draft ")+draft.revision:t("Opens a new draft")}{t(". Review settings before saving and publishing.")}</small>
            </div>:<div className="kitTools profileEntry">
              {session.user.role==="analyst"&&<Link className="button primary" data-upload-guide to="/engagements">
                <Upload/>{t("Choose engagement to upload results")}</Link>}
              <SampleLink source={source}/>
              {session.user.role==="analyst"&&<small>{t("To upload results, open your engagement and choose Evidence → Upload results.")}</small>}</div>)}
            {manager&&<Link to={"/components?reader="+reader.id}><Activity/> {t("Component settings and history")}</Link>}
          </section>
          {editor?<Editor focusImport={state?.focusImport===true} key={key} source={source} reader={reader} period={session.period_id} original={view==="new"?undefined:selected}
            saved={saved} cancel={()=>navigate(link(source,reader.id,id??undefined))}/>:
            selected?<Review key={selected.id} source={source} reader={reader} row={selected} versions={versions} manage={manager} ask={ask}/>:
            <section className="box"><h2>{t("No available revision")}</h2><p>{manager?t("Save a draft before reviewing it for publication."):t("Only published revisions of enabled readers are available.")}</p></section>}
        </>}
      </div>
    </div>
    {action&&manager&&<Confirm action={action} reader={reader} row={selected} source={source}
      period={session.period_id} saved={saved} close={()=>ask(undefined)}/>}
  </section>;
}
