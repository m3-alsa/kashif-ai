import {useEffect,useState,type FormEvent} from "react";
import {formatTimestamp as date,useText} from "../../locale";
import {api,explain,Fault} from "../access/api";
import type {Batch,ImportGrants,IssuedImportGrant,ImportGrantInput} from "../../../../../docs/api/contracts";

type Props={batch:Batch;period:string;revision:number};
const formats:Record<ImportGrantInput["format"],string>={"nmap-xml":"Nmap XML","nuclei-jsonl":"Nuclei JSONL"};

// Closing the panel or changing the batch discards credentials, form state and retry keys.
export function ImportGrantsPanel(props:Props){
  const t=useText();
  const [open,setOpen]=useState(false);
  return <details className="importGrants" data-import-grants onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t("Local import grants")} · <bdi>{props.batch.reference}</bdi></summary>
    {open&&<GrantEditor {...props}/>}
  </details>;
}

function GrantEditor({batch,period,revision}:Props){
  const t=useText();
  const path="batches/"+batch.id+"/import-grants";
  const [scope,set]=useState<ImportGrants>();
  const [refresh,reload]=useState(0);
  const [issued,show]=useState<IssuedImportGrant>();
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const [retry,freeze]=useState<{key:string;id?:string;body:object}>();
  useEffect(()=>{
    let stale=false;
    set(undefined);fail("");
    api<ImportGrants>(path,{period}).then(value=>{if(!stale)set(value);})
      .catch(e=>{if(!stale)fail(explain(e));});
    return ()=>{stale=true;};
  },[path,period,revision,refresh]);

  async function change(body:object,id?:string){
    if(busy||id&&!window.confirm(t("Revoke this grant and stop further imports?")))return;
    const key=retry?.key??crypto.randomUUID();
    wait(true);show(undefined);fail("");
    try{
      const options={method:"POST" as const,period,key,body};
      if(id)await api("import-grants/"+id+"/revoke",options);
      else show(await api<IssuedImportGrant>(path,options));
      freeze(undefined);reload(value=>value+1);
    }catch(e){
      const uncertain=!(e instanceof Fault)||e.status>=500||e.problem.code==="pending";
      freeze(uncertain?{key,id,body}:undefined);
      fail(uncertain?"Response not confirmed. Retry the same request to recover its result.":explain(e));
    }finally{wait(false);}
  }
  function issue(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(retry){if(!retry.id)void change(retry.body);return;}
    const data=new FormData(event.currentTarget);
    void change({period_id:data.get("period_id"),format:data.get("format"),minutes:Number(data.get("minutes"))});
  }
  return <div className="grantEditor">
    <p>{t("Local import allows file submission and status checks only. The analyst reviews each reading in Evidence.")}</p>
    <small>{t("Batch ID")} · <code dir="ltr">{batch.id}</code></small>
    {issued&&<div className="nativeImport">
      <strong>{t("Grant ID")} · <bdi>{issued.id}</bdi></strong>
      {issued.token?<label>{t("Copy the token now and share it securely with the assigned analyst. It appears once.")}
        <input dir="ltr" autoComplete="off" readOnly data-grant-token value={issued.token} onFocus={e=>e.target.select()}/></label>:
        <p role="status">{t("This grant was issued earlier. If you lost the token, revoke the grant and issue a new one.")}</p>}
      <button onClick={()=>show(undefined)} data-grant-hide>{t("Close")}</button>
    </div>}
    {error&&<p role="alert">{t(error)}</p>}
    {!scope&&!error&&<p role="status">{t("Loading…")}</p>}
    {scope&&<>
      {!scope.external?<p>{t("Only external batches support local imports.")}</p>:
        !scope.analysts.length?<p>{t("Assign an active analyst before issuing a grant.")}</p>:
        <form onSubmit={issue} className="grantFields">
          <label>{t("Analyst")}<select required name="period_id" disabled={busy||!!retry}>
            <option value="">{t("Choose an analyst")}</option>
            {scope.analysts.map(a=><option key={a.period_id} value={a.period_id}>{a.display_name} · {a.period_id.slice(0,8)}</option>)}
          </select></label>
          <label>{t("Source")}<select name="format" disabled={busy||!!retry}>
            {Object.entries(formats).map(([v,label])=><option key={v} value={v}>{label}</option>)}
          </select></label>
          <label>{t("Duration (minutes)")}<select name="minutes" disabled={busy||!!retry}>
            {[15,30,60].map(n=><option key={n}>{n}</option>)}
          </select></label>
          <button className="primary" type="submit" data-grant-issue disabled={busy||!!issued||!!retry?.id}>
            {t(retry&&!retry.id?"Retry same request":"Issue grant")}</button>
        </form>}
      {scope.grants.map(row=><div className="fileBar grantRow" key={row.id} data-grant-row>
        <div><strong><bdi>{row.display_name}</bdi> · <bdi>{formats[row.format]}</bdi></strong>
          <small>{t("Grant ID")} · <bdi>{row.id}</bdi></small>
          <small>{t("Assignment ID")} · <bdi>{row.period_id}</bdi></small>
          <small>{t("Expires")} · {date(row.expires_at)} · {t("Last used")} · {row.last_used_at?date(row.last_used_at):t("Never used")}</small>
        </div>
        {row.revoked_at?<span data-grant-revoked>{t("Revoked")} · {date(row.revoked_at)}</span>:
          Date.parse(row.expires_at)<=Date.now()?<span>{t("Expired")}</span>:
          <button data-grant-revoke disabled={busy||!!retry&&retry.id!==row.id} onClick={()=>change({},row.id)}>
            {t(retry?.id===row.id?"Retry same request":"Revoke")}</button>}
      </div>)}
    </>}
  </div>;
}
