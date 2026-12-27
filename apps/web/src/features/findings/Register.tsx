import {RecordTitle} from "../SectionTitle";
import {WorkspacePanel} from "../shell/WorkspacePanel";
import {useText} from "../../locale";
import {useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Link,useSearchParams} from "react-router";
import {ArrowDown,ArrowUp,ArrowUpDown,Bookmark,CircleAlert,CircleCheck,CircleX,Columns3,Download,
  Filter,Info,Orbit,Radar,Search,TriangleAlert,X} from "lucide-react";
import type {Engagement,Finding,Summary} from "../../../../../docs/api/contracts";
import {Metric} from "../shell/RecordControls";
import {destination,filters,levels,reset,short,type Change} from "./data";
import {Pager,usePosition,type Positions,type Position} from "./navigation";
import {pageWindow,rowLimit} from "../tables/Paging";
import {Columns,visibleColumns} from "../tables/Columns";
import {columns,compareTraining,encodeOrder,ordering,titles,toggleOrder,type Column} from "./order";
import {SavedViews,restore} from "./SavedViews";
import {SelectionBar,useSelection} from "./Selection";
import {Export} from "./Export";
import "./register.css";

const icons={critical:CircleX,high:TriangleAlert,medium:CircleAlert,low:CircleCheck,info:Info,unknown:CircleAlert};
const widths={title:260,severity:130,asset_name:190,source:140,verdict:150,last_seen:160};
const focusModes={
  pending:"Pending",
  urgent:"P1 & P2",
  "needs-priority":"Confirmed without priority",
  "needs-review":"High or critical · awaiting verdict",
};
function inFocus(row:Finding,mode:string){
  switch(mode){
    case "pending":return row.verdict==="pending";
    case "urgent":return row.priority===1||row.priority===2;
    case "needs-priority":return row.verdict==="confirmed"&&row.priority==null;
    case "needs-review":return ["high","critical"].includes(row.severity)&&row.verdict==="pending";
    default:return true;
  }
}

const formatSource=(source?:string)=>source==="nuclei"?"Nuclei":source==="nmap"?"Nmap":source||"—";
const formatter=(language:string)=>new Intl.DateTimeFormat(language,{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"UTC"});

/** Quote every cell, including embedded quotes, and neutralise spreadsheet formulas. */
function download(rows:Finding[],shown:Column[],training:boolean){
  const cell=(value:string)=>'"'+(/^[\s\uFEFF]*[=+@-]/.test(value)?"'":"")+value.replaceAll('"','""')+'"';
  const records=[["ID","Priority",...shown.map(c=>titles[c])],...rows.map(row=>[row.id,row.priority?"P"+row.priority:"",...shown.map(c=>row[c]??"")])];
  const blob=new Blob(["\uFEFF"+records.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const link=document.createElement("a");
  link.href=URL.createObjectURL(blob);
  link.download=(training?"training-":"")+"findings.csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

/** Count last sightings per UTC day, not a fabricated severity history. */
function Trend({days,level}:{days:number[];level:string}){
  const max=Math.max(...days);
  if(!max)return null;
  const points=days.map((n,i)=>[i*10,31-26*n/max]);
  const line=points.slice(1).reduce((d,[x,y],i)=>d+" C"+(x-5)+" "+points[i][1]+" "+(x-5)+" "+y+" "+x+" "+y,"M"+points[0].join(" "));
  const id="trend-"+level;
  return <svg className="rgTrend" viewBox="0 0 110 38" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".3"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
    </linearGradient></defs>
    <path d={line+" L110 38 H0 Z"} fill={"url(#"+id+")"}/>
    <path d={line} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none"/>
  </svg>;
}

type Props={evidence?:string;analyst?:boolean;workspace?:Engagement;rows:Finding[];counts?:Summary;ready:boolean;failed?:boolean;change:Change;positions:Positions;
  tools:ReactNode;status:ReactNode;training?:boolean;detail:(row:Finding,saved?:Position)=>ReactNode};
export function Register({evidence,analyst,workspace,rows,counts,ready,failed,change,positions,tools,status,training=false,detail}:Props){
  const t=useText();
  const [query]=useSearchParams();
  const date=useMemo(()=>formatter(document.documentElement.lang==="ar"?"ar":"en-GB"),[t]);
  const term=query.get("q")??"",level=query.get("severity"),verdict=query.get("verdict");
  const [text,search]=useState(term),[menu,open]=useState("");
  const [layout,setLayout]=useState(positions.layout);
  const columnToggle=useRef<HTMLButtonElement>(null);
  function closeColumns(){open("");columnToggle.current?.focus();}
  const [pins,pin]=useState(positions.pins);
  function updateLayout(next:typeof layout){positions.layout=next;setLayout(next);}
  const input=useRef<HTMLInputElement>(null);
  const selected=query.get("finding"),bookmarked=query.get("pinned")==="1";
  const {split,remember,saved}=usePosition(positions,ready,selected);
  const rules=useMemo(()=>ordering(query),[query]);
  const [multi,setMulti]=useState(false);
  useEffect(()=>{search(term);open("");},[query,term]);
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if(event.key==="Escape"){
        if(menu==="columns")closeColumns();else open("");
      }
      if(event.key==="/"&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&
          !(event.target as Element)?.closest?.("input,select,textarea,[contenteditable]")){
        event.preventDefault();input.current?.focus();
      }
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[menu]);
  // Focus is a client-side view. Never send unsupported scope parameters to the API.
  const focus=query.get("focus")??"";
  // Quick links replace one another but keep the server filters and selected severity.
  const quick=useMemo(()=>{
    let saved=0,pending=0;
    for(const row of rows){
      if(level&&row.severity!==level)continue;
      if(pins.has(row.id))saved++;
      if(inFocus(row,"pending"))pending++;
    }
    return {saved,pending};
  },[rows,level,pins]);
  const scoped=useMemo(()=>rows.filter(row=>inFocus(row,focus)&&(!bookmarked||pins.has(row.id))),[rows,focus,bookmarked,pins]);
  const filtered=useMemo(()=>{
    const list=scoped.filter(r=>!level||r.severity===level);
    if(training&&rules.length)list.sort((a,b)=>compareTraining(a,b,rules));
    return list;
  },[scoped,level,rules,training]);
  const stats=useMemo(()=>{
    const day=(row:Finding)=>Math.floor(Date.parse(row.last_seen??"")/86400000);
    const last=scoped.reduce((n,row)=>Math.max(n,day(row)||0),0);
    return levels.map(key=>{
      const items=scoped.filter(row=>row.severity===key);
      const series=Array<number>(12).fill(0);
      items.forEach(row=>{const i=11-last+day(row);if(i>=0&&i<12)series[i]++;});
      return {key,items,series,last};
    }).filter(({key,items})=>key!=="unknown"||items.length||key===level);
  },[scoped,level]);
  const index=selected?filtered.findIndex(item=>item.id===selected):-1;
  const size=rowLimit(query.get("rows"));
  const {page,start,end,resize}=pageWindow(filtered.length,size,Number(query.get("page")),index);
  const visible=filtered.slice(start,end);
  const serverFilters=new URLSearchParams([...query].filter(([key])=>filters.includes(key))).toString();
  const selection=useSelection(JSON.stringify([workspace?.id,workspace?.period_id,serverFilters,focus,bookmarked,ready]));
  const checked=visible.filter(r=>selection.ids.has(r.id)).length;
  const target=selected?filtered[index]:undefined;
  const expanded=!!target||!!selected;
  const shown=visibleColumns(layout);
  const compact=expanded?shown.filter(c=>c==="title"||c==="severity"||c==="verdict"||c===layout.sticky):shown;
  const width=(c:Column)=>layout.widths[c]??widths[c];
  const custom=!!layout.sticky||Object.keys(layout.widths).length>0;
  const active=filters.filter(k=>query.has(k));
  function apply(values:Record<string,string>){change({...reset,...values});}
  function badge(row:Finding,c:Column){
    switch(c){
      case "title":return <Link data-finding={row.id} preventScrollReset
        to={destination(query,{...reset,page:String(page),finding:row.id})}>
        <bdi>{row.title}</bdi><small>{row.priority?"P"+row.priority+" · ":""}F-{short(row.id)}</small></Link>;
      case "severity":return <span className="rgLevel" data-level={row.severity}><i/>{t(row.severity)}</span>;
      case "asset_name":return <><bdi>{row.asset_name||short(row.asset_id)}</bdi>
        {!training&&row.asset_name&&<small>{short(row.asset_id)}</small>}</>;
      case "source":return <span className="rgSource" data-reader={row.source}>
        {row.source==="nuclei"?<Orbit/>:row.source==="nmap"?<Radar/>:null}{formatSource(row.source)}</span>;
      case "verdict":return <span className="rgStatus" data-state={row.verdict}>{t(row.verdict.replaceAll("_"," "))}</span>;
      case "last_seen":return row.last_seen?<time title={row.last_seen}>{date.format(new Date(row.last_seen))}</time>:"—";
    }
  }
  return <div className="rg">
    {workspace&&!training&&<WorkspacePanel job={workspace}>
      <Link data-quick="bookmarked" aria-current={(bookmarked)||undefined} to={destination(query,{...reset,pinned:bookmarked?"":"1",focus:""})}>
        <Bookmark/><span>{t("Bookmarked")}</span><small>{ready?quick.saved:"—"}</small>
      </Link>
      <Link data-quick="pending" aria-current={(focus==="pending")||undefined} to={destination(query,{...reset,pinned:"",focus:focus==="pending"?"":"pending"})}>
        <CircleAlert/><span>{t("Pending")}</span><small>{ready?quick.pending:"—"}</small>
      </Link>
    </WorkspacePanel>}
    <RecordTitle area="findings" title={t(training?"Training findings":"Findings")} count={ready?filtered.length:undefined}>
      {tools}
      <button data-export-open="" disabled={!filtered.length||(!training&&!workspace)} className="rgDownload"
        onClick={()=>training?download(filtered,shown,true):open("export")}><Download/>{training?t("Export CSV"):t("Export findings")}</button>
    </RecordTitle>
    {menu==="export"&&workspace&&<Export job={workspace} shown={shown} rows={rows} matches={filtered} picked={selection.ids}
      order={encodeOrder(rules)||"priority"} filters={new URLSearchParams([...query].filter(([k])=>[...filters,"focus"].includes(k))).toString()}
      close={()=>open("")}/>}
    <div className="rgStats" style={{gridTemplateColumns:"repeat("+stats.length+",1fr)"}}>
      {stats.map(({key,items,series,last})=><Metric key={key} tone={key} level={key} icon={icons[key]} label={t(key)}
        value={ready?items.length:"—"} selected={key===level}
        title={last?t("Last sightings per UTC day · 12 days ending")+" "+new Date(last*86400000).toISOString().slice(0,10):t("No observed dates")}
        onClick={()=>apply({severity:level===key?"":key})}>
        {ready&&<><Trend days={series} level={key}/>
          {!!scoped.length&&<span className="severityShare" aria-hidden="true"><i style={{width:items.length*100/scoped.length+"%"}}/></span>}</>}</Metric>)}
    </div>
    <div className="frSplit" data-expanded={expanded} ref={split} onClickCapture={remember}>
      <section className="frList">
        <div className="rgTools">
          <form className="toolbar" onSubmit={e=>{e.preventDefault();apply({q:text.trim()});}}>
            <Search/><input ref={input} aria-label={t("Search findings")} placeholder={t("Search findings…")} type="search"
              maxLength={120} value={text} onChange={e=>search(e.target.value)}/><button aria-label={t("Search")} title={t("Press / to focus")}>/</button>
          </form>
          {!training&&<select data-risk-focus="" aria-label={t("Risk focus")} value={focus} onChange={e=>apply({focus:e.target.value})}>
            <option value="">{t("All priorities")}</option>
            {Object.entries(focusModes).map(([value,name])=><option key={value} value={value}>{t(name)}</option>)}
          </select>}
          <button aria-label={t("Bookmarked findings")} title={t("Bookmarks in this view")} aria-pressed={bookmarked}
            onClick={()=>apply({pinned:bookmarked?"":"1"})}><Bookmark/>{ready?focus?filtered.filter(row=>pins.has(row.id)).length:quick.saved:"—"}</button>
          {(active.length>0||bookmarked||focus)&&<button aria-label={t("Clear filters")} onClick={()=>apply({pinned:"",focus:"",...Object.fromEntries(filters.map(k=>[k,""]))})}><X/></button>}
          <button aria-expanded={menu==="filters"} onClick={()=>open(menu==="filters"?"":"filters")}><Filter/>{t("Filters")}{active.length?" · "+active.length:""}</button>
          {workspace&&<button data-views="" aria-expanded={menu==="views"} onClick={()=>open(menu==="views"?"":"views")}>{t("Saved views")}</button>}
          <button ref={columnToggle} data-column-toggle="" aria-expanded={menu==="columns"} onClick={()=>open(menu==="columns"?"":"columns")}><Columns3/>{t("Columns")}</button>
        </div>
        {menu==="filters"&&<div className="rgOptions">
          <button type="button" aria-pressed={multi} onClick={()=>setMulti(!multi)}>{t("Multi-column sort")}</button>
          <small>{t("Shift + click to sort by up to three columns")}</small>
          {rules.length>0&&<button onClick={()=>apply({sort:"",dir:"",then:""})}>{t("Reset sort")}</button>}
          <select aria-label={t("Verdict")} value={verdict??""} onChange={e=>apply({verdict:e.target.value})}>
            <option value="">{t("All verdicts")}</option>
            {["pending","potential","confirmed","false_positive","inconclusive"].map(v=><option key={v} value={v}>{t(v.replaceAll("_"," "))}</option>)}
          </select>
          <select aria-label={t("Severity")} value={level??""} onChange={e=>apply({severity:e.target.value})}>
            <option value="">{t("All severities")}</option>{levels.map(v=><option key={v} value={v}>{t(v)}</option>)}
          </select>
          {filters.slice(3).map(key=>query.has(key)&&<button key={key} onClick={()=>apply({[key]:""})}>{key.replace("_id","")} {short(query.get(key)!)} <X/></button>)}
        </div>}
        {menu==="columns"&&<Columns layout={layout} columns={columns} locked="title" titles={titles} widths={widths}
          change={updateLayout} close={closeColumns}/>}
        {menu==="views"&&workspace&&<SavedViews job={workspace} close={()=>open("")}
          current={{columns:layout.order,widths:layout.order.map(width),hidden:layout.hidden,sticky:layout.sticky??null,
            size,spacing:layout.spacing,order:encodeOrder(rules)||"priority",
            filters:new URLSearchParams([...query].filter(([key])=>[...filters,"focus"].includes(key))).toString()}}
          apply={view=>{
            updateLayout(restore(view));
            const [first,...rest]=view.order==="priority"?[]:view.order.split(",");
            apply({...Object.fromEntries([...filters,"focus","pinned"].map(k=>[k,""])),
              ...Object.fromEntries(new URLSearchParams(view.filters)),rows:String(view.size),
              sort:first?.replace(/^-/,"")??"",dir:first?first.startsWith("-")?"desc":"asc":"",then:rest.join(",")});
          }}/>}
        {workspace&&!!selection.ids.size&&<SelectionBar job={workspace} rows={filtered} selection={selection}
          query={serverFilters?"?"+serverFilters:""} order={encodeOrder(rules)||"priority"}
          bookmark={ids=>{const next=new Set([...pins,...ids]);positions.pins=next;pin(next);}}/>}
        {failed?<p role="alert">{t("Could not load findings. Refresh to retry.")}</p>:!ready?<p role="status">{t("Loading findings…")}</p>:
          !filtered.length?<div className="frEmpty"><h2>{active.length||bookmarked||focus?t("No matching findings"):t("No findings yet")}</h2>
          {!training&&evidence&&!active.length&&!bookmarked&&!focus?<div className="findingGuide">
            {analyst&&counts?.review_readings?.length?<div className="reviewQueue">
              <strong>{t("Latest Nuclei readings awaiting review")}</strong>
              <small>{t("Compare before approval. Observation counts may differ from finding counts.")}</small>
              {counts.review_readings.map(r=><Link key={r.id} data-reading-review="" to={evidence+"&"+new URLSearchParams({
                batch:r.batch_id,receipt:r.receipt_id,reading:r.id
              })}>
                <span>{t("Receipt")} <bdi>#{r.number}</bdi></span>
                <span>{t(r.state==="partial"?"Partial reading":"Complete reading")}</span>
                <span>{r.count} {t("observations")}</span>
                <strong>{t("Review reading")}</strong>
              </Link>)}
            </div>:<p>{analyst?t("Reading a file does not publish findings. Nmap updates assets and services. For Nuclei, open the reading, compare it with the current one and apply it after review."):
              t("No findings have been applied. Ask the assigned analyst to review the Nuclei readings.")}</p>}
            <Link data-review-evidence to={evidence}>{t("Review evidence")}</Link>
          </div>:<p>{counts?.rows===null?t("No applied reading in this scope. Totals are unknown."):t("Try another filter or check the available evidence.")}</p>}</div>:
          <div className="frScroll"><table className="k-table" aria-label={t("Findings")} data-spacing-mode={layout.spacing}
            style={custom?{width:compact.reduce((sum,key)=>sum+width(key),workspace?85:45)}:undefined}><thead><tr>
            {workspace&&<th className="pickCell"><input data-pick-page="" type="checkbox" aria-label={t("Select page")}
              checked={checked===visible.length} ref={el=>{if(el)el.indeterminate=checked>0&&checked<visible.length;}}
              onChange={e=>selection.choose(visible,e.target.checked)}/></th>}
            {compact.map(c=>{
            const rank=rules.findIndex(r=>r.key===c),rule=rules[rank];
            const Arrow=rule?rule.desc?ArrowDown:ArrowUp:ArrowUpDown;
            return <th key={c} data-col={c} data-sticky={layout.sticky===c||undefined} style={custom?{width:width(c)}:undefined}
              data-rank={rule?rank+1:undefined} aria-sort={rule?rule.desc?"descending":"ascending":"none"}>
              <button title={t("Shift + click to sort by up to three columns")} onClick={e=>apply(toggleOrder(rules,c,multi||e.shiftKey))}>
                {t(titles[c])}<Arrow/>{rule&&rules.length>1&&<sup>{rank+1}</sup>}</button></th>;
          })}<th aria-label={t("Bookmark")}/></tr></thead>
          <tbody>{visible.map(row=><tr key={row.id} aria-selected={row.id===target?.id}>
            {workspace&&<td className="pickCell"><input data-pick-row="" type="checkbox" aria-label={t("Select row")+" · "+row.title}
              checked={selection.ids.has(row.id)} onChange={e=>selection.choose([row],e.target.checked)}/></td>}
            {compact.map(c=><td key={c} data-col={c} data-sticky={layout.sticky===c||undefined}>{badge(row,c)}</td>)}
            <td><button disabled={bookmarked&&row.id===selected} aria-label={t("Bookmark")+" "+row.title} aria-pressed={pins.has(row.id)} onClick={()=>{
              const next=new Set(pins);
              if(!next.delete(row.id))next.add(row.id);
              positions.pins=next;
              pin(next);
            }}><Bookmark/></button></td>
          </tr>)}</tbody></table></div>}
        <Pager page={page} total={filtered.length} pageSize={size}
          onSize={next=>change({rows:String(next),page:String(resize(next))})}/>
      </section>
      {expanded&&<aside className="frDetail">
        <button className="rgClose" aria-label={t("Close finding")} onClick={()=>change({finding:"",occurrence:"",observation:"",field:""})}><X/>{t("All findings")}</button>
        {target?detail(target,saved):<p>{t("Selection unavailable. Choose a visible finding.")}</p>}
      </aside>}
    </div>
    <footer className="frTotals" aria-live="polite">{(focus||bookmarked)&&<strong>{t("Before quick filters")}</strong>}<span><b>{counts?.rows??"—"}</b> {t("records")}</span>
      <span>{counts?.unique_findings??"—"} {t("unique")}</span><span>{counts?.confirmed??"—"} {t("confirmed")}</span>{status}</footer>
  </div>;
}
