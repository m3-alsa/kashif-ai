import {useEffect,useRef,useState} from "react";
import {Download,X} from "lucide-react";
import type {Csrf,Engagement,Finding,FindingExport,FindingExportInput} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {api,Fault} from "../access/api";
import {titles,type Column} from "./order";

const labels={id:"ID",priority:"Priority",...titles};
type Key=keyof typeof labels;
async function checksum(bytes:ArrayBuffer){
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

type Props={job:Engagement;shown:Column[];rows:Finding[];matches:Finding[];picked:Set<string>;
  order:string;filters:string;close:()=>void};

export function Export({job,shown,rows,matches,picked,order,filters,close}:Props){
  const t=useText();
  const visible:Key[]=["id","priority",...shown];
  const keys:Key[]=[...visible,...(Object.keys(titles) as Column[]).filter(k=>!shown.includes(k))];
  const [columns,choose]=useState<Key[]>(visible),[format,select]=useState<"csv"|"xlsx">("csv");
  const [only,restrict]=useState(!!picked.size),[error,fail]=useState(""),[working,busy]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),active=useRef<AbortController|null>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{active.current?.abort();el.close();};
  },[]);
  const ids=new Set(matches.filter(row=>!only||picked.has(row.id)).map(row=>row.id));
  async function save(){
    const controller=new AbortController();
    active.current=controller;
    busy(true);fail("");
    try{
      const period=job.period_id,key=crypto.randomUUID(),path="engagements/"+job.id+"/finding-exports";
      const snapshot=await checksum(new TextEncoder().encode(rows.map(row=>row.id+":"+row.version).join("\n")).buffer);
      const spec:FindingExportInput={format,columns:keys.filter(k=>columns.includes(k)),order,filters,
        mask:rows.map(row=>ids.has(row.id)?"1":"0").join(""),snapshot};
      controller.signal.throwIfAborted();
      const receipt=await api<FindingExport>(path,{method:"POST",body:spec,period,key,timeoutMs:60000});
      if(receipt.count!==ids.size)throw Error("Changed selection");
      const csrf=await api<Csrf>("auth/csrf");
      const response=await fetch("/api/v1/"+path+"/file",{method:"POST",credentials:"same-origin",cache:"no-store",
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)]),
        headers:{"Content-Type":"application/json","X-CSRFToken":csrf.csrf_token,"X-Period-ID":period,"Idempotency-Key":key},
        body:JSON.stringify({...spec,ticket:receipt.ticket})});
      if(!response.ok)throw new Fault(await response.json(),response.status);
      const bytes=await response.arrayBuffer();
      if(await checksum(bytes)!==receipt.digest)throw Error("Byte mismatch");
      controller.signal.throwIfAborted();
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
      link.download="findings."+format;
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
      close();
    }catch(problem){
      if(controller.signal.aborted)return;
      if(problem instanceof Fault&&[401,403,404].includes(problem.status))
        window.dispatchEvent(new Event("live-revoked"));
      fail("Export stopped. Refresh the list and verify access.");
    }finally{busy(false);}
  }
  return <dialog ref={dialog} className="exportDialog" onCancel={e=>{e.preventDefault();close();}} aria-label={t("Export findings")}>
    <div><h2>{t("Export findings")}</h2><button aria-label={t("Close")} onClick={close}><X/></button></div>
    <fieldset disabled={working}>
      <div>
        <select aria-label={t("Format")} data-export-format="" value={format} onChange={e=>select(e.target.value==="xlsx"?"xlsx":"csv")}>
          <option value="csv">CSV</option><option value="xlsx">{t("Excel · XLSX")}</option>
        </select>
        <select aria-label={t("Records to export")} value={only?"picked":"all"} onChange={e=>restrict(e.target.value==="picked")}>
          <option value="all">{t("All matches")} · {matches.length}</option>
          {!!picked.size&&<option value="picked">{t("Selected rows")} · {picked.size}</option>}
        </select>
      </div>
      <div><button onClick={()=>choose(shown)}>{t("Visible columns")}</button>
        <button data-export-none="" onClick={()=>choose([])}>{t("Clear selection")}</button></div>
      <section>{keys.map(k=><label key={k}><input type="checkbox" data-export-column={k} checked={columns.includes(k)}
        onChange={e=>choose(e.target.checked?[...columns,k]:columns.filter(c=>c!==k))}/>{t(labels[k])}</label>)}</section>
      {rows.length>10000&&<small role="alert">{t("Narrow the search to 10,000 records or fewer.")}</small>}
      {error&&<small role="alert">{t(error)}</small>}
      <button className="rgDownload" data-export-save="" disabled={!ids.size||!columns.length||rows.length>10000} onClick={save}>
        <Download/>{working?t("Preparing export…"):t("Download")} · {ids.size}</button>
    </fieldset>
  </dialog>;
}
