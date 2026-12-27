import {useEffect,useState} from "react";
import {useText} from "../../locale";
import {api} from "../access/api";
import {time,label,pages} from "./library";
import type {Component,MeasurementPage} from "../../../../../docs/api/contracts";

/** Structural self-tests belong to an installed component, never to a customer's file. */
export function ReaderChecks({reader}:{reader:string}){
  const t=useText();
  const [open,toggle]=useState(false),[history,change]=useState<string[]>([]);
  const [data,show]=useState<MeasurementPage>(),[failed,fail]=useState(false);
  useEffect(()=>{
    if(!open)return;
    let stale=false;
    show(undefined);fail(false);
    void pages<Component>("components").then(async components=>{
      const component=components.find(c=>c.kind==="reader"&&c.reader_id===reader);
      const cursor=history.at(-1);
      const page=component?await api<MeasurementPage>("components/"+component.id+"/measurements?limit=10"+
        (cursor?"&cursor="+encodeURIComponent(cursor):"")):{items:[],total:0,next_cursor:null};
      if(!stale)show(page);
    }).catch(()=>{if(!stale)fail(true);});
    return ()=>{stale=true;};
  },[reader,open,history]);
  return <details data-reader-checks onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>{t("Reader self-test history")}</summary>
    <small>{t("Checks the installed contract and a synthetic file. It cannot confirm your field mapping.")}</small>
    {failed?<p role="alert">{t("Revision unavailable or changed. Reload the library.")}</p>:
      !data?<p role="status">{t("Loading reading profiles…")}</p>:<>
        {!data.items.length&&<p>{t("No measurement")}</p>}
        {data.items.map((row,i)=><div className="rLine" key={i} data-check-state={row.readiness}>
          <time dateTime={row.measured_at}>{time(row.measured_at)}</time>
          <span>{t(label(row.readiness))}</span>
        </div>)}
        <div className="actions">
          <button disabled={!history.length} onClick={()=>change(history.slice(0,-1))}>{t("Previous")}</button>
          <button disabled={!data.next_cursor} onClick={()=>change([...history,data.next_cursor!])}>{t("Next")}</button>
        </div>
      </>}
  </details>;
}
