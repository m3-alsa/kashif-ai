import {useEffect,useState} from "react";
import {Save,Trash2,X} from "lucide-react";
import {useText} from "../../locale";
import {api,Fault} from "../access/api";
import type {Engagement,FindingView,FindingViews} from "../../../../../docs/api/contracts";
import type {Layout} from "../tables/Columns";
import {columns,type Column} from "./order";

export function restore(view:FindingView):Layout<Column>{
  return {order:view.columns as Column[],hidden:view.hidden as Column[],spacing:view.spacing,
    sticky:view.sticky as Column||undefined,
    widths:Object.fromEntries(view.columns.map((c,i)=>[c,view.widths[i]]))};
}

type Props={job:Engagement;current:Omit<FindingView,"name">;apply:(view:FindingView)=>void;close:()=>void};
export function SavedViews({job,current,apply,close}:Props){
  const t=useText();
  const [store,set]=useState<FindingViews>(),[name,type]=useState(""),[busy,waiting]=useState(false);
  const [message,notify]=useState(""),[retry,refresh]=useState(0);
  const path="engagements/"+job.id+"/finding-views",period=job.period_id;
  function fail(error:unknown){
    if(error instanceof Fault&&[403,404].includes(error.status))window.dispatchEvent(new Event("live-revoked"));
    notify(error instanceof Fault&&error.status===409?"Saved views changed. Reload before editing.":"Could not load or save views.");
  }
  useEffect(()=>{
    let active=true;
    set(undefined);notify("");
    api<FindingViews>(path,{period}).then(data=>{if(active)set(data);})
      .catch(error=>{if(active)fail(error);});
    return ()=>{active=false;};
  },[path,period,retry]);
  const entries=store?.views??[];
  const label=name.trim();
  const same=entries.find(view=>view.name.toLowerCase()===label.toLowerCase());
  async function save(views:FindingView[]){
    if(!store||busy)return;
    waiting(true);notify("");
    try{
      set(await api<FindingViews>(path,{method:"PUT",body:{views},key:crypto.randomUUID(),version:store.version,period}));
      type("");
    }catch(error){fail(error);}
    finally{waiting(false);}
  }
  return <section className="columnMenu savedViews" aria-label={t("Saved views")}>
    <div className="columnsBar"><b>{t("Saved views")}</b><button onClick={close} aria-label={t("Close")}><X/></button></div>
    <small>{t("Includes search and filters, layout, sorting and page size. Selections stay temporary.")}</small>
    {message?<p role="alert">{t(message)} <button onClick={()=>refresh(retry+1)}>{t("Reload")}</button></p>:
    !store?<p role="status">{t("Loading…")}</p>:<>
      <form onSubmit={event=>{
        event.preventDefault();
        if(!label||(!same&&entries.length>=8))return;
        void save([...entries.filter(view=>view!==same),{...current,name:label}]);
      }}>
        <input data-view-name="" placeholder={t("View name")} aria-label={t("View name")} value={name}
          required maxLength={60} onChange={e=>type(e.target.value)}/>
        <button data-save-view="" disabled={busy||!label||(!same&&entries.length>=8)}>
          <Save/>{same?t("Update view"):t("Save view")}</button>
      </form>
      {entries.map(view=><div key={view.name}>
        <button data-apply-view="" disabled={busy||view.columns.some(c=>!columns.includes(c as Column))}
          onClick={()=>apply(view)}>{view.name}</button>
        <button aria-label={t("Delete view")+" · "+view.name} disabled={busy}
          onClick={()=>{if(confirm(t("Delete view")+" · "+view.name+"?"))void save(entries.filter(v=>v!==view));}}><Trash2/></button>
      </div>)}
      <small>{entries.length} / 8</small>
    </>}
  </section>;
}
