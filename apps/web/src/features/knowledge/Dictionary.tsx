import {RowLimit} from "../tables/Paging";
import {SectionTitle} from "../SectionTitle";
import {useText} from "../../locale";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, BookOpen, BookPlus, CheckCircle2, ChevronRight, FilePenLine, History,
  Link2, LockKeyhole, Pencil, Plus, RefreshCw, Search, Send } from "lucide-react";
import type { Dictionary, Entry, Session } from "../../../../../docs/api/contracts";
import { api, explain } from "../access/api";
import { TermEditor, type Intent } from "./TermEditor";
import "./dictionary.css";

type Catalog = { editions:Dictionary[]; active?:Dictionary; terms:Entry[] };
type Page<T> = { items:T[]; next_cursor:string|null };

/** Resolve every alias against the selected edition, including targets on other pages. */
async function readAll<T extends {id:string}>(path:string, cancelled:()=>boolean) {
  const rows = new Map<string,T>();
  let cursor:string|null = null;
  do {
    const query = new URLSearchParams({limit:"100"});
    if (cursor) query.set("cursor",cursor);
    const page:Page<T> = await api(path+"?"+query);
    for (const row of page.items) rows.set(row.id,row);
    cursor = page.next_cursor;
  } while (cursor && !cancelled());
  return [...rows.values()];
}

const icons = {draft:FilePenLine,published:CheckCircle2,retired:History};

function RevisionState({value}:{value:Dictionary["state"]}) {
  const t=useText();
  const Icon = icons[value];
  return <span className={"revisionStatus "+value}><Icon/>{t(value)}</span>;
}

export function DictionaryView({session}:{session:Session}) {
  const t=useText();
  const manager = session.user.role==="manager";
  const [params,navigate] = useSearchParams();
  const accessCheck = manager ? undefined : session;
  const selected = params.get("revision");
  const [catalog,set] = useState<Catalog>();
  const [problem,fail] = useState("");
  const [revision,update] = useState(0);
  const [intent,edit] = useState<Intent>();
  const [pending,open] = useState<string>();
  const [query,search] = useState("");
  const [category,filter] = useState("");
  const [count,more] = useState(20);
  const [size,resize]=useState(20);

  // Only navigate once the editor has unmounted and released its unsaved-change guard.
  useEffect(()=>{
    if (pending) { open(undefined); navigate({revision:pending}); }
  },[pending,navigate]);

  useEffect(()=>{
    let stale = false;
    async function load() {
      set(undefined); fail("");
      const editions = await readAll<Dictionary>("dictionaries",()=>stale);
      editions.sort((a,b)=>b.revision-a.revision);
      const active = selected===null ? editions[0] : editions.find(row=>row.id===selected);
      if (stale) return;
      if (selected!==null && !active) {fail("This revision is unavailable.");return;}
      const terms = active ? await readAll<Entry>("dictionaries/"+active.id+"/entries",()=>stale) : [];
      if (!stale) set({editions,active,terms:terms.sort((a,b)=>a.label.localeCompare(b.label))});
    }
    void load().catch(error=>{if(!stale)fail(explain(error));});
    return ()=>{stale=true;};
  },[selected,revision,accessCheck]);

  function refresh(id?:string) {
    edit(undefined); search(""); filter(""); more(size);
    if (id && id!==selected) open(id);
    else update(v=>v+1);
  }

  const {editions,active,terms} = catalog ?? {editions:[],terms:[]};
  const editable = manager && active?.state==="draft";
  const draft = editions.find(row=>row.state==="draft");
  const categories = [...new Set(terms.map(row=>row.category))].sort();
  const aliases = terms.filter(t=>t.alias_of_id).length;
  const labels = new Map(terms.map(t=>[t.id,t.label]));
  const filtered = terms.filter(row=>(!category || row.category===category) &&
    [row.label,row.normalized_key,row.definition,row.category,labels.get(row.alias_of_id??"")]
      .join(" ").toLowerCase().includes(query.toLowerCase().trim()));

  return <section className="glossary">
    <div className="heading">
      <div><SectionTitle area="dictionary">{t("Dictionary")}</SectionTitle><p>{t("Shared terms, definitions and aliases")}</p></div>
      <div className="actions">
        <button className="icon" aria-label={t("Reload dictionary")} onClick={()=>refresh()}><RefreshCw/></button>
        {manager && catalog && !draft && <button data-new-revision className="primary" onClick={()=>edit({kind:"new"})}>
          <BookPlus/>{t("New revision")}</button>}
        {editable && active && <button className="primary" data-publish disabled={!terms.length}
          onClick={()=>edit({kind:"publish",edition:active})}><Send/>{t("Publish revision")}</button>}
      </div>
    </div>
    {problem ? <div className="box"><p role="alert">{t(problem)}</p><Link to="/dictionary">{t("Current dictionary")}</Link></div> :
     !catalog ? <div className="box" role="status">{t("Loading dictionary…")}</div> :
     !active ? <section className="box empty"><BookOpen/><h2>{t("No published dictionary yet")}</h2>
        <p>{manager?t("Create the first draft to add terms."):t("Your manager has not published any terms yet.")}</p></section> :
     <div className="dictionaryGrid">
       <aside className="editions box"><h2><History/> {t("Revisions")}</h2>
         {editions.map(row=><Link key={row.id} to={"?revision="+row.id}
           onClick={()=>{search("");filter("");more(size);}} aria-current={row.id===active.id?"page":undefined}>
           <span>{t("Revision")} {row.revision}<ChevronRight/></span><RevisionState value={row.state}/>
         </Link>)}
       </aside>
       <section className="termPanel tablePanel" data-state={active.state}>
         <div className="editionHeading">
           <div><div className="title"><h2>{t("Revision")} {active.revision}</h2><RevisionState value={active.state}/></div>
             <div className="termTotals">
               <span><b>{terms.length}</b> {terms.length===1?t("term"):t("terms")}</span>
               <span><b>{categories.length}</b> {categories.length===1?t("category"):t("categories")}</span>
               <span><b>{aliases}</b> {aliases===1?t("alias"):t("aliases")}</span>
             </div>
           </div>
           {editable ? <button data-add-term onClick={()=>edit({kind:"add",edition:active})}><Plus/>{t("Add term")}</button> :
             <span className="sealed"><LockKeyhole/> {t("Read only")}</span>}
         </div>
         <div className="tools">
           <label className="search"><Search/><input type="search" aria-label={t("Search terms")} placeholder={t("Search terms or definitions")}
             value={query} onChange={e=>{search(e.target.value);more(size);}}/></label>
           <select aria-label={t("Filter category")} value={category} onChange={e=>{filter(e.target.value);more(size);}}>
             <option value="">{t("All categories")}</option>{categories.map(value=><option key={value}>{value}</option>)}
           </select>
         </div>
         <div className="termList">
         {filtered.length>10&&<RowLimit size={size} onChange={n=>{resize(n);more(n);}}/>}
         {filtered.slice(0,count).map(row=><article key={row.id} data-term>
           <span className={"termIcon"+(row.alias_of_id?" alias":"")}>{row.alias_of_id?<Link2/>:<BookOpen/>}</span>
           <div className="termContent">
             <div className="labels"><strong><bdi>{row.label}</bdi></strong><span><bdi>{row.category}</bdi></span>
               {row.alias_of_id && <span className="alias"><ArrowUpRight/> {t("Alias of")} <bdi>{labels.get(row.alias_of_id)}</bdi></span>}
             </div>
             <p dir="auto">{row.definition}</p><code><bdi>{row.normalized_key}</bdi></code>
           </div>
           {editable && <button className="icon" aria-label={t("Edit ")+row.label} onClick={()=>edit({kind:"edit",item:row,edition:active})}><Pencil/></button>}
         </article>)}
         {!filtered.length && <div className="empty"><BookOpen/><h2>{terms.length?t("No matching terms"):t("No terms yet")}</h2>
           {terms.length ? <button onClick={()=>{search("");filter("");}}>{t("Clear filters")}</button> : <p>{t("Add a primary term before creating aliases.")}</p>}</div>}
         {filtered.length>count && <div className="pagination"><span>{count} {t("of")} {filtered.length} {t("terms")}</span>
           <button onClick={()=>more(count+size)}>{t("Show more")}</button></div>}
         </div>
       </section>
     </div>}
    {intent&&<TermEditor intent={intent} period={session.period_id} terms={terms} close={()=>edit(undefined)} refresh={refresh}/>}
  </section>;
}
