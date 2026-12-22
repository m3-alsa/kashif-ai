import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleX,
  Columns3, Download, Filter, Info, Orbit, Radar, Search, SearchX, TriangleAlert, X } from "lucide-react";
import { assets, findings, history, levels, list, states, type Finding, type Level } from "./sample";
import { Badge, State } from "./Records";
import { Popover, useWorkspace } from "./Workspace";

const icons = {Critical:CircleX, High:TriangleAlert, Medium:CircleAlert, Low:CircleCheck, Info};
const columns = ["Severity","Asset","Source","Status","Last seen"] as const;
const size = 7;

function Trend({level, count}: {level:Level;count:number}) {
  const values = [...history[level],count];
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const points = values.map((n,i)=>[i*10, 34-(n-min)*29/range]);
  let d = "M" + points[0].join(" ");
  for(let i=1;i<points.length;i++){
    const [x,y] = points[i];
    d += " C"+(x-6)+" "+points[i-1][1]+" "+(x-4)+" "+y+" "+x+" "+y;
  }
  return <svg className="trend" viewBox="0 0 110 47" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={level} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".22"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
    </linearGradient></defs>
    <path d={d+" L110 47 H0 Z"} fill={"url(#"+level+")"}/>
    <path d={d} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none"/>
  </svg>;
}

function exportSample(records: Finding[]) {
  const csv = [["Finding","ID",...columns],...records.map(f=>
    [f.title,f.id,f.severity,f.asset.host,f.source,f.status,f.recorded])]
    .map(row=>row.map(field=>'"'+field.replaceAll('"','""')+'"').join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  a.download = "cedar-sample-findings.csv";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export function Findings(){
  const [params, setParams] = useSearchParams();
  const {query,search,bookmarks,bookmark,hidden,hide} = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const severity = params.get("severity");
  const source = params.get("source");
  const status = params.get("status");
  const view = params.get("view");
  const sort = ["Finding", ...columns].find(key => key === params.get("sort")) ?? "Last seen";
  const desc = params.get("dir") ? params.get("dir")==="desc" : sort==="Last seen";
  const asset = params.get("asset");
  const filtered = findings.filter(f=>
    (view!=="saved" || bookmarks.includes(f.id)) &&
    (view!=="review" || f.status==="In review") &&
    (!severity || severity===f.severity) &&
    (!source || source===f.source) &&
    (!status || status===f.status) &&
    (!asset || f.asset===assets[Number(asset)]) &&
    [f.title,f.id,f.asset.host,f.asset.ip,f.source].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  function value(f:Finding) {
    return ({"Finding":f.title,Severity:String(levels.indexOf(f.severity)),Asset:f.asset.host,
      Source:f.source,Status:f.status} as Record<string,string>)[sort] ?? f.recorded;
  }
  filtered.sort((a,b)=>value(a).localeCompare(value(b))*(desc?-1:1));
  const pages = Math.ceil(filtered.length/size);
  const page = Math.min(pages || 1, Math.max(1, parseInt(params.get("page")||"1") || 1));
  const start = (page-1)*size;
  const from = list+"?"+params;
  const filters = [severity,source,status,asset].filter(Boolean).length;
  const scoped = view==="saved" || view==="review";

  // Only non-sensitive public choices go in history. A search stays in tab memory.
  function update(entries: Record<string,string>, replace=false) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [key,v] of Object.entries(entries)) {
      if (v) next.set(key,v);
      else next.delete(key);
    }
    setParams(next, {replace,preventScrollReset:true});
  }
  useEffect(()=>{
    const focus = (e:KeyboardEvent)=>{
      if(e.key==="/" && !e.metaKey && !e.ctrlKey && !e.altKey && document.activeElement!==input.current){
        e.preventDefault(); input.current?.focus();
      }
    };
    window.addEventListener("keydown",focus);
    return ()=>window.removeEventListener("keydown",focus);
  },[]);

  function heading(key:string) {
    const Icon=sort!==key ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
    return <th key={key} aria-sort={sort!==key?"none":desc?"descending":"ascending"}>
      <button onClick={()=>update({sort:key,dir:sort===key&&!desc?"desc":"asc"})}>{key}<Icon/></button>
    </th>;
  }
  function filter(label:string,key:string,options:readonly string[]) {
    return <label>{label}<select aria-label={label} value={params.get(key) || ""}
      onChange={e=>update({[key]:e.target.value})}>
      <option value="">All</option>{options.map(o=><option key={o}>{o}</option>)}
    </select></label>;
  }
  return <main>
    <div className="heading">
      <div className="title"><h1 tabIndex={-1}>{view==="saved"?"Bookmarked":view==="review"?"In review":"Findings"}</h1>
        <span className="total">{filtered.length}</span></div>
      <button className="primary" disabled={!filtered.length} onClick={()=>exportSample(filtered)}>
        <Download/>Export<span className="optional"> CSV</span></button>
    </div>
    {!scoped && <div className="stats" aria-label="Severity in the full sample engagement">
      {levels.map(level=>{
        const count = findings.filter(f=>f.severity===level).length;
        const Icon = icons[level];
        return <button key={level} className={"stat "+level} aria-pressed={level===severity}
          title={level+" · "+count+" findings in the engagement · 12-day sample trend"}
          onClick={()=>update({severity:level===severity?"":level})}>
          <span><Icon/>{level}</span><strong>{count}</strong><Trend level={level} count={count}/>
        </button>;
      })}
    </div>}
    <section className="tablePanel" aria-label="Finding results">
      <div className="toolbar">
        <div className="search"><Search/><input type="search" ref={input} aria-label="Search findings"
          placeholder="Search findings…" value={query} onChange={e=>{
            search(e.target.value);
            if(params.has("page")) update({},true);
          }}/>{!query&&<kbd>/</kbd>}</div>
        <Popover label="Filters" active={!!filters} trigger={<><Filter/>Filters{filters ? " ("+filters+")":""}</>}>
          <strong>Filter findings</strong>
          {filter("Severity","severity",levels)}
          {view!=="review" && filter("Status","status",states)}
          {filter("Source","source",["Nmap","Nuclei"])}
          <button onClick={()=>update({severity:"",status:"",source:"",asset:""})}>Clear filters</button>
        </Popover>
        <Popover label="Columns" trigger={<><Columns3/>Columns</>}>
          <strong>Visible columns</strong>
          {columns.map(c=><label key={c}><input type="checkbox" checked={!hidden.includes(c)}
            onChange={()=>hide(hidden.includes(c)?hidden.filter(x=>x!==c):[...hidden,c])}/>{c}</label>)}
        </Popover>
      </div>
      {!!filters && <div className="chips">{["severity","status","source","asset"].filter(k=>params.get(k)).map(k=>
        <button key={k} onClick={()=>update({[k]:""})}>{k==="asset"?assets[Number(asset)]?.host || "Unknown asset":params.get(k)}<X/></button>
      )}</div>}
      <div className="scroll" role="region" aria-label="Findings table" tabIndex={0}>
        <table><thead><tr>{heading("Finding")}{columns.filter(c=>!hidden.includes(c)).map(heading)}
          <th aria-label="Bookmark"></th></tr></thead>
          <tbody>{filtered.slice(start,start+size).map(f=>{
            const saved=bookmarks.includes(f.id);
            return <tr key={f.id}>
              <td><Link className="finding" id={f.id} to={list+"/"+f.id} state={{from}}>
                <strong><bdi>{f.title}</bdi></strong><small>{f.id}</small></Link></td>
              {!hidden.includes("Severity")&&<td><Badge item={f}/></td>}
              {!hidden.includes("Asset")&&<td><bdi>{f.asset.host}</bdi><small>{f.asset.ip}</small></td>}
              {!hidden.includes("Source")&&<td><span className="source">
                {f.source==="Nmap"?<Radar/>:<Orbit/>}{f.source}</span></td>}
              {!hidden.includes("Status")&&<td><State value={f.status}/></td>}
              {!hidden.includes("Last seen")&&<td><time dateTime={f.recorded} title={f.recorded}>{f.seen}</time></td>}
              <td><button className="icon mark" aria-label={"Bookmark "+f.id} aria-pressed={saved}
                onClick={()=>bookmark(f.id)}><Bookmark fill={saved?"currentColor":"none"}/></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!filtered.length && <div className="empty"><SearchX/><h2>{filters||query?"No matching findings":"No bookmarks yet"}</h2>
        <button onClick={()=>{search("");setParams({});}}>Show all findings</button></div>}
      {!!filtered.length && <div className="pagination">
        <span>Showing <b>{start+1}–{Math.min(start+size,filtered.length)}</b> of <b>{filtered.length}</b> findings</span>
        <div><button aria-label="Previous page" disabled={page===1} onClick={()=>update({page:String(page-1)})}><ChevronLeft/></button>
          {Array.from({length:pages},(_,i)=>i+1).map(n=>
            <button key={n} aria-label={"Page "+n} aria-current={n===page?"page":undefined}
              onClick={()=>{if(page!==n)update({page:String(n)});}}>{n}</button>)}
          <button aria-label="Next page" disabled={page===pages} onClick={()=>update({page:String(page+1)})}><ChevronRight/></button>
        </div>
      </div>}
    </section>
  </main>;
}
