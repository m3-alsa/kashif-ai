import {Paged,RowLimit,rowLimit} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {WorkspacePanel} from "../shell/WorkspacePanel";
import {useText} from "../../locale";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowLeft,ArrowRight,BookOpen,Network,RefreshCw,Search,Server,Table2} from "lucide-react";
import type {Asset,Engagement,Observation,Relation} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {details,useInventory,type Details,type Reference} from "./data";
import {ServiceLinks} from "./ServiceLinks";
import {Topology} from "./Topology";
import "./assets.css";

type Change=(fields:Record<string,string>,replace?:boolean)=>void;
const date=(value:string|null)=>value?new Date(value).toLocaleString(document.documentElement.lang==="ar"?"ar":"en-GB"):null;
const short=(id:string)=>id.slice(0,8);


function ObservationDetail({id,period,field,close}:{id:string;period:string;field:string;close:()=>void}){
  const t=useText();
  const [record,set]=useState<Observation>();
  const [failed,fail]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    let active=true;
    heading.current?.focus();
    api<Observation>("observations/"+id,{period}).then(row=>{
      if(row.id!==id)throw Error("Mismatched observation");
      if(active)set(row);
    }).catch(()=>{if(active)fail(true);});
    return ()=>{active=false;};
  },[id,period]);
  return <section className="atDetails" data-observation-detail>
    <button onClick={close}><ArrowLeft/>{t("Back to asset")}</button>
    <h2 ref={heading} tabIndex={-1}>{t("Source observation")}</h2>
    {failed?<p role="alert">{t("Observation unavailable. Check your assignment.")}</p>:!record?
      <p role="status">{t("Verifying source…")}</p>:<>
        <strong>{t(record.kind)} · #{record.ordinal}</strong>
        <p><code>{record.locator}</code></p>
        <small>{t("Observed")} · {date(record.observed_at)??t("Not recorded")}</small>
        {record.normalized.map(pair=><div className="atField" data-match={field===pair.key} key={pair.key}>
          <small>{pair.key}</small><b><bdi>{pair.value}</bdi></b>
          <code>{record.field_sources.find(f=>f.key===pair.key)?.value??t("Locator unavailable")}</code>
        </div>)}
      </>}
  </section>;
}

function Relations({rows,names,inspect}:{rows:Relation[];names:Map<string,string>;inspect:(id:string)=>void}){
  const t=useText();
  return <div className="atScroll" data-relation-table>
    {rows.length?<Paged rows={rows}>{pageRows=><table><caption>{t("Documented relationships")}</caption>
      <thead><tr><th>{t("From → To")}</th><th>{t("Type")}</th><th>{t("Basis")}</th><th>{t("Sources")}</th></tr></thead>
      <tbody>{pageRows.map(row=><tr key={row.id}>
        <td>{names.get(row.from_asset_id)} <ArrowRight/> {names.get(row.to_asset_id)}</td>
        <td>{t(row.kind)}</td><td><strong>{t(row.state)}</strong></td>
        <td>{row.sources.map(id=><button data-relation-source key={id} onClick={()=>inspect(id)}>
          <BookOpen/>{short(id)}</button>)}</td>
      </tr>)}</tbody>
    </table>}</Paged>:<p className="atNote">{t("No documented relationships in this selection.")}</p>}
  </div>;
}

function isAddress(name:string){
  if(/^(?:\d{1,3}\.){3}\d{1,3}$/.test(name))return name.split(".").every(part=>Number(part)<=255&&String(Number(part))===part);
  return /^[0-9a-f:]+$/i.test(name)&&name.includes(":")&&URL.canParse("http://["+name+"]");
}
type PanelProps={asset:Asset;matches:Asset[];suggestions:Asset[];select:(id:string)=>void;scope:Reference&{analyst:boolean};service:string;change:Change;reload:()=>void};
function AssetPanel({asset,matches,suggestions,select,scope,service,change,reload}:PanelProps){
  const t=useText();
  const [query]=useSearchParams();
  const [data,set]=useState<Details>();
  const [source,inspect]=useState("");
  const [serviceTerm,filterServices]=useState("");
  const [error,fail]=useState(false);
  const {period,caseId}=scope;
  useEffect(()=>{
    const controller=new AbortController();
    details(asset,{period,caseId},controller.signal).then(result=>{
      if(!controller.signal.aborted)set(result);
    }).catch(()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[asset.id,period,caseId]);
  if(error)return <p role="alert">{t("Could not verify this asset.")} <button onClick={reload}>{t("Retry")}</button></p>;
  if(!data)return <p role="status">{t("Checking service evidence…")}</p>;
  const {facts,services}=data;
  const matching=services.filter(s=>[s.port+"/"+s.transport,s.name,s.product,s.release]
    .join(" ").toLowerCase().includes(serviceTerm.trim().toLowerCase()));
  const citations=facts.filter(f=>service?f.service_id===service:!f.service_id);
  const selected=services.find(s=>s.id===service);
  const observation=query.get("observation"),field=query.get("field")??"";
  // Bookmarks can outlive an approved reading. Require an exact current citation.
  if(source)return <ObservationDetail key={source} id={source} period={period} field="" close={()=>inspect("")}/>;
  if(observation){
    const close=()=>change({observation:"",field:""},true);
    if(!citations.some(f=>f.observation_id===observation&&f.field===field)){
      return <div data-missing-citation><p role="alert">{t("This source is no longer linked to the selection.")}</p>
        <button onClick={close}>{t("View current evidence")}</button></div>;
    }
    return <ObservationDetail key={observation} id={observation} period={period} field={field} close={close}/>;
  }
  const position=matches.findIndex(item=>item.id===asset.id);
  return <section className="atDetails" data-asset-detail={asset.id}>
    <div className="atType"><Server/>{t(asset.kind)} · {short(asset.id)}</div>
    <h2><bdi>{asset.display_name}</bdi></h2>
    {!!asset.aliases?.length&&<small><bdi>{asset.aliases.join(" · ")}</bdi></small>}
    <Link to={"/findings?"+new URLSearchParams({case:caseId,period,asset_id:asset.id})}>{t("View findings")} <ArrowRight/></Link>
    <small>{t("Last observed")} · {date(asset.last_seen)??t("Not recorded")}</small>
    <p className="atHint">{t("Identity is tied to this source record. Matching addresses are kept separate.")}</p>
    {matches.length>1&&<button type="button" data-next-match=""
      onClick={()=>select(matches[(position+1)%matches.length].id)}>
      {t("Next record with the same name or address")} <bdi>{position+1} / {matches.length}</bdi>
    </button>}
    {suggestions.length>0&&<div data-address-suggestion="">
      <p className="atHint">{t("Same address in a different record type. Review only.")}</p>
      {suggestions.map(row=><button key={row.id} onClick={()=>select(row.id)}>
        <bdi>{row.display_name}</bdi> · {t(row.kind)} · <bdi>{row.id.slice(0,8)}</bdi>
      </button>)}
    </div>}
    <h3>{t("Services")} <small>{matching.length} {t("of")} {services.length}</small></h3>
    {services.length>1&&<input type="search" data-service-search="" aria-label={t("Search services")}
      placeholder={t("Port, transport, product or version")} value={serviceTerm}
      onChange={e=>filterServices(e.target.value)}/>}
    {!matching.length&&services.length>0&&<button onClick={()=>filterServices("")}>{t("No matches · Clear search")}</button>}
    <div className="atServices">
    <Paged rows={matching} selected={service}>{pageRows=>pageRows.map(s=><button key={s.id} className="atService" data-service={s.id} aria-pressed={service===s.id}
      onClick={()=>change({service:service===s.id?"":s.id})}>
      <b>{s.port}/{s.transport}</b>
      <span>{s.name||t("Unnamed service")}<small>{[s.product,s.release].filter(Boolean).join(" ")||t("Software not reported")}</small></span>
    </button>)}</Paged>
    </div>
    {!services.length&&<p className="atHint">{t("No open service with a documented transport and port in the applied readings.")}</p>}
    <ServiceLinks rows={data.links.filter(row=>!service||row.service_id===service)}
      period={period} analyst={scope.analyst} reload={reload} inspect={inspect}/>
    {service&&<button onClick={()=>change({service:""})}><ArrowLeft/>{t("All host fields")}</button>}
    {service&&!selected&&<p role="alert">{t("Service unavailable for this asset.")}</p>}
    <h3>{selected?selected.port+"/"+selected.transport:t("Asset")} {t("Evidence")} <small>{citations.length}</small></h3>
    <Paged rows={citations}>{pageRows=>pageRows.map(f=><button className="atFact" data-citation key={f.observation_id+f.field}
      onClick={()=>change({observation:f.observation_id,field:f.field})}>
      <span><small>{f.field}</small><bdi>{f.value}</bdi><code>{f.locator}</code></span><BookOpen/>
    </button>)}</Paged>
  </section>;
}

function Context({job,reload}:{job:Engagement;reload:()=>void}){
  const t=useText();
  return <div className="atHead"><div><small>{job.client_name} / {job.reference} · {job.name}</small>
    <SectionTitle area="assets">{t("Assets & services")}</SectionTitle></div>
    <button onClick={reload}><RefreshCw/>{t("Refresh")}</button>
  </div>;
}

export function Assets({analyst}:{analyst:boolean}){
  const [query]=useSearchParams();
  const caseId=query.get("case")??"",period=query.get("period")??"";
  return <InventoryPage key={caseId+":"+period} caseId={caseId} period={period} analyst={analyst}/>;
}

function InventoryPage(scope:Reference&{analyst:boolean}){
  const t=useText();
  const {inventory,error,reload}=useInventory(scope);
  const [query,go]=useSearchParams();
  const [term,search]=useState(query.get("q")??"");
  const viewport=useRef<HTMLDivElement>(null);
  // Restore the bookmarked row inside the table without moving the page or map.
  useLayoutEffect(()=>{
    const box=viewport.current;
    const row=box?.querySelector("tr[aria-selected=true]");
    if(!box||!row)return;
    const bounds=box.getBoundingClientRect(),item=row.getBoundingClientRect();
    if(item.top<bounds.top||item.bottom>bounds.bottom)
      box.scrollTop+=item.top-bounds.top-(box.clientHeight-item.height)/2;
  },[inventory,query,term]);
  const q=query.get("q")??"";
  useEffect(()=>search(q),[q]);
  const change:Change=(fields,replace=false)=>{
    const next=new URLSearchParams(query);
    for(const [key,value] of Object.entries(fields))if(value)next.set(key,value);else next.delete(key);
    go(next,{replace,preventScrollReset:true});
  };
  if(error)return <div className="box"><p role="alert">{t("Inventory unavailable. Check your connection and assignment.")}</p>
    <button onClick={reload}>{t("Retry")}</button> <Link to="/engagements">{t("Engagements")}</Link></div>;
  if(!inventory)return <p role="status">{t("Checking access to applied readings…")}</p>;
  const countLabel=(count:number,noun:string)=>count+" "+t(noun)+(count===1||t(noun)!==noun?"":"s");
  const {assets,edges,job}=inventory;
  const target=query.get("asset");
  const view=query.get("view");
  const table=view==="table"||(!view&&assets.length>100);
  const zoom=Math.min(200,Math.max(50,Number(query.get("zoom"))||100));
  const rows=assets.filter(a=>[a.display_name,a.kind,t(a.kind),a.id,...(a.aliases??[])].join(" ").toLowerCase().includes(term.trim().toLowerCase()));
  const selected=target?rows.find(a=>a.id===target||a.endpoint_ids?.includes(target)):rows[0];
  // Derive the window from the selection, so back/forward and bookmarks agree.
  const size=query.has("rows")?rowLimit(query.get("rows")):25;
  const offset=Math.floor(Math.max(0,selected?rows.indexOf(selected):0)/size)*size;
  const names=new Map(rows.map(a=>[a.id,a.display_name]));
  const visible=edges.filter(e=>names.has(e.from_asset_id)&&names.has(e.to_asset_id));
  const attached=new Set(visible.flatMap(e=>[e.from_asset_id,e.to_asset_id]));
  const connected=visible.filter(e=>e.from_asset_id===selected?.id||e.to_asset_id===selected?.id);
  const observation=query.get("observation");
  const reset={service:"",observation:"",field:""};
  const select=(asset:string)=>{
    change({...reset,asset});
    if(matchMedia("(max-width:960px)").matches){
      document.querySelector(".atGrid aside")?.scrollIntoView({block:"start"});
    }
  };
  const inspect=(id:string)=>{
    const edge=visible.find(r=>r.sources.includes(id));
    if(edge)change({observation:id,field:"",service:"",asset:edge.from_asset_id});
  };
  const linkSource=observation&&!query.get("field")&&connected.some(r=>r.sources.includes(observation));
  const all=()=>{search("");change({...reset,q:"",asset:""});};
  const evidence="/files?"+new URLSearchParams({case:scope.caseId,period:scope.period});
  return <section className="atPage">
    <WorkspacePanel job={job}>{assets.length>0&&<>
      <Link to={"?"+new URLSearchParams({...Object.fromEntries(query),view:"table"})} aria-current={(table)||undefined}><Table2/><span>{t("Table")}</span><small>{rows.length}</small></Link>
      <Link to={"?"+new URLSearchParams({...Object.fromEntries(query),view:"map"})} aria-current={(!table)||undefined}><Network/><span>{t("Map")}</span></Link>
    </>}</WorkspacePanel>
    <Context job={job} reload={reload}/>
    <div className="atStats"><strong><Server/>{countLabel(assets.length,"asset")}</strong>
      <span><Network/>{countLabel(edges.filter(e=>e.state==="observed").length,"observed link")}</span>
      <span><Network strokeDasharray="3 3"/>{countLabel(edges.filter(e=>e.state==="inferred").length,"inferred link")}</span>
      <Link to={evidence}>{t("Applied readings")} <ArrowRight/></Link></div>
    {!assets.length?<div className="atBlank"><Server/><h2>{t("No assets yet")}</h2>
      <p>{t("Open Evidence and review a saved reading. Only applied readings contribute to this inventory.")}</p>
      <Link to={evidence}>{t("View evidence")}</Link></div>:<>
      <div className="atTools">
        <label><Search/><input type="search" placeholder={t("Filter by address, name or ID")} data-asset-search
          aria-label={t("Filter assets")} value={term} onChange={e=>{search(e.target.value);change({...reset,asset:"",q:e.target.value},true);}}/></label>
        <small>{rows.length} {t("of")} {assets.length} {t("assets")}</small>
        <button aria-pressed={!table} onClick={()=>change({view:"map"})}><Network/>{t("Map")}</button>
        <button data-table-mode aria-pressed={table} onClick={()=>change({view:"table"})}><Table2/>{t("Table")}</button>
      </div>
      {!rows.length?<div className="atBlank"><h2>{t("No matching assets")}</h2>
        <button data-clear-assets onClick={all}>{t("Clear filters")}</button></div>:
      <div className="atGrid">
        <div className="atMain">
          <div className="atCard">
            {table?<Relations rows={visible} names={names} inspect={inspect}/>:
              <Topology assets={rows} edges={visible} zoom={zoom} selected={selected?.id} select={select}
                scale={n=>change({zoom:String(n)},true)}/>}
          </div>
          {rows.length>10&&<div className="atPager">
            <RowLimit size={size} onChange={n=>change({rows:String(n)})}/>
            <button data-prev-assets="" disabled={!offset} onClick={()=>select(rows[offset-size].id)}>{t("Previous")}</button>
            <small>{offset+1}–{Math.min(offset+size,rows.length)} {t("of")} {rows.length} {t("assets")}</small>
            <button disabled={offset+size>=rows.length} onClick={()=>select(rows[offset+size].id)}>{t("Next")}</button>
          </div>}
          <div className="atCard atScroll" ref={viewport} key={offset}>
            <table><caption>{t("Asset inventory")}</caption>
              <thead><tr><th>{t("Asset")}</th><th>{t("Type")}</th><th>{t("Relationships")}</th><th>{t("Last observed")}</th></tr></thead>
              <tbody>{rows.slice(offset,offset+size).map(a=><tr key={a.id} aria-selected={a===selected}>
                <td><button onClick={()=>select(a.id)} data-asset-row={a.id} aria-pressed={a===selected}>
                  <span><bdi>{a.display_name}</bdi><small>{short(a.id)}</small></span></button></td>
                <td>{t(a.kind)}</td><td>{attached.has(a.id)?t("Linked"):t("No visible link")}</td><td>{date(a.last_seen)??t("Not recorded")}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {!table&&connected.length>0&&<div className="atCard"><Relations rows={connected} names={names} inspect={inspect}/></div>}
        </div>
        <aside className="atCard" aria-label={t("Selected asset")}>
          {!selected?<div data-missing-asset className="atBlank"><h2>{t("Selection unavailable")}</h2>
            <button onClick={all}>{t("Show all assets")}</button></div>:observation&&linkSource?
            <ObservationDetail key={observation} id={observation} period={scope.period} field={query.get("field")??""}
              close={()=>change({observation:"",field:""})}/>:
            <AssetPanel key={selected.id} asset={selected} select={select}
              suggestions={isAddress(selected.display_name)?rows.filter(a=>a.kind!==selected.kind&&a.display_name===selected.display_name):[]}
              matches={rows.filter(a=>a.kind===selected.kind&&a.display_name===selected.display_name)} scope={scope} change={change}
              service={query.get("service")??""} reload={reload}/>}
        </aside>
      </div>}
    </>}
  </section>;
}
