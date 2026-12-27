import {useText} from "../../locale";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useBlocker} from "react-router";
import {X} from "lucide-react";
import {api,explain,Fault} from "../access/api";
import {actions,readiness,status,type Data,type Intent} from "./data";
import type {Outcome,ScopeTarget} from "../../../../../docs/api/contracts";

type Props={data:Data; intent:Intent; period:string; close:()=>void; saved:(id:string)=>void};

// Resolve the server's field pointer to a UI label without rendering raw paths.
const fieldLabels:Record<string,string>={
  name:"Name",reference:"Reference",active:"Active client",contract_ref:"Contract reference",
  grantor:"Granted by",purpose:"Purpose",recipient_ref:"Recipient reference",
  scope:"Authorized limits",starts_at:"Starts · local time",ends_at:"Ends · local time",
  dictionary_version_id:"Dictionary",authorization_id:"Assessment authorization",
  limits:"Authorized limits",exclusions:"Exclusions · one per line",account_id:"Account",reason:"Reason",
  targets:"Authorized IP addresses and ports",
};

function local(value:string) {
  const instant=new Date(value);
  return new Date(instant.getTime()-instant.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

function fields(data:FormData) {
  const result:Record<string,unknown>={};
  const targets:ScopeTarget[]=[];
  for(const [key,raw] of data) {
    const value=String(raw).trim();
    if(key.startsWith("targets:")){
      for(const line of value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)){
        const [address,...rest]=line.split(/\s+/);
        const ports=rest.join(" ").split(",").map(p=>/^\d+$/.test(p.trim())?Number(p):0);
        targets.push({limit:key.slice(8),address,ports});
      }
    }
    else if(key==="scope" || key==="exclusions") result[key]=value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    else if(key==="limits") result[key]=data.getAll(key);
    else if(value) result[key]=key.endsWith("_at") ? new Date(value).toISOString() : value;
  }
  if(targets.length) result.targets=targets;
  return result;
}

export function Editor({data:d,intent,period,close,saved}:Props) {
  const t=useText();
  const {kind:k,grant}=intent;
  const {client:c,job:j}=d;
  const {analyst,reviewer}=readiness(d,Date.now());
  const permits=d.grants.filter(g=>status(g,Date.now())==="valid" && g.purpose==="assessment");
  const [permitId,choose]=useState(permits.find(g=>g.id===d.scope?.authorization_id)?.id??permits[0]?.id);
  const selected=permits.find(g=>g.id===permitId);
  const [purpose,select]=useState("assessment");
  const [busy,wait]=useState(false), [dirty,mark]=useState(false), [error,fail]=useState<string|{field:string}>("");
  const [uncertain,remember]=useState("");
  const modal=useRef<HTMLDialogElement>(null);
  const blocker=useBlocker(dirty||busy);
  const [discard,ask]=useState(false);
  const leaving=discard||blocker.state==="blocked";
  const draft=k==="createEngagement"||k==="editEngagement";
  const assigning=k==="analyst"||k==="reviewer";
  const action=assigning?"assign":k;
  const clients="clients/"+c?.id, jobs="engagements/"+j?.id;
  const paths={createClient:"clients",updateClient:clients,grant:clients+"/authorizations",
    revoke:"authorizations/"+grant?.id+"/revoke",createEngagement:clients+"/engagements",
    editEngagement:jobs,addScope:jobs+"/scopes",assign:jobs+"/assignments",
    activate:jobs+"/activate",cancelEngagement:jobs+"/cancel"};
  const version=k==="updateClient"?c?.version:k==="revoke"?grant?.version:
    ["createClient","grant","createEngagement"].includes(k)?undefined:j?.version;
  const edit=k==="editEngagement"?j:undefined;
  const [today]=useState(()=>Date.now());
  const start=edit?.starts_at??(draft?permits[0]?.starts_at:undefined)??new Date(today-60000).toISOString();
  const end=edit?.ends_at??(draft?permits[0]?.ends_at:undefined)??new Date(today+30*86400000).toISOString();

  useEffect(()=>{modal.current?.showModal();},[]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);
  function stay(){ask(false);blocker.reset?.();}
  function cancel(){if(!busy){if(leaving)stay();else if(dirty)ask(true);else close();}}
  async function check(key:string){
    wait(true);
    try{
      const result=await api<Outcome>("requests/"+key+"?action="+action,{period});
      if(result.state==="committed" && result.result_ref) saved(result.result_ref);
      else if(result.state==="rejected"){remember(""); fail("Request rejected. Review your changes.");}
      else fail("Request pending. Check again shortly.");
    }catch{fail("Could not confirm the outcome. Check again before resubmitting.");}
    finally{wait(false);}
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||leaving||uncertain)return;
    const form=new FormData(e.currentTarget);
    const body=fields(form);
    if(k==="updateClient") body.active=form.has("active");
    if(assigning) body.role=k;
    if(k==="activate") Object.assign(body,{scope_id:j?.scope_id,dictionary_version_id:j?.dictionary_version_id,
      analyst_assignment_id:analyst?.id,reviewer_assignment_id:reviewer?.id});
    const key=crypto.randomUUID();
    wait(true);fail("");
    try {
      const result=await api<{id:string}>(paths[action],{period,key,version,body,
        method:k==="updateClient"||k==="editEngagement"?"PUT":"POST"});
      saved(result.id);
    }catch(err){
      if(err instanceof Fault && !["unavailable","pending","internal_error"].includes(err.problem.code)){
        const pointer=err.problem.issues?.[0]?.path?.split("/")[1];
        const field=pointer&&Object.hasOwn(fieldLabels,pointer)?fieldLabels[pointer]:undefined;
        fail(err.problem.code==="invalid_transition"?"This action is no longer available. Reload and check the authorization and assignments.":
          field&&err.problem.code==="invalid"?{field}:explain(err));
      } else {remember(key);await check(key);}
    }finally{wait(false);}
  }
  return <dialog className="caseEditor" ref={modal} aria-labelledby="case-title" onCancel={e=>{e.preventDefault();cancel();}}>
    <div className="heading"><h2 id="case-title">{t(actions[k])}</h2><button aria-label={t("Close")} disabled={busy} onClick={cancel}><X/></button></div>
    {leaving&&!busy&&<section><h2>{t("Discard unsaved changes?")}</h2><div className="actions">
      <button onClick={stay}>{t("Keep editing")}</button><button className="danger" onClick={()=>blocker.state==="blocked"?blocker.proceed():close()}>{t("Discard")}</button>
    </div></section>}
    <form hidden={leaving&&!busy} onChange={()=>mark(true)} onSubmit={submit}>
      {k!=="createClient"&&<p>{c?.reference} · {c?.name}{j&&!["grant","revoke","updateClient","createEngagement"].includes(k)?" / "+j.reference:""}</p>}
      {(draft||k==="createClient"||k==="updateClient")&&<>
        <label>{t("Name")}<input name="name" maxLength={240} required dir="auto" defaultValue={k==="updateClient"?c?.name:edit?.name}/></label>
        {k!=="updateClient"?<label>{t("Reference")}<input name="reference" required maxLength={48} defaultValue={edit?.reference}/></label>:
        <label className="activeField"><input type="checkbox" name="active" defaultChecked={c?.active}/>{t("Active client")}</label>}
      </>}
      {k==="grant"&&<>
        <label>{t("Contract reference")}<input name="contract_ref" required maxLength={128}/></label>
        <label>{t("Granted by")}<input name="grantor" required maxLength={160}/></label>
        <label>{t("Purpose")}<select name="purpose" value={purpose} onChange={e=>select(e.target.value)}>
          {["assessment","delivery","followup","risk"].map(v=><option key={v} value={v}>{t(v)}</option>)}
        </select></label>
        {purpose==="delivery"&&<label>{t("Recipient reference")}<input name="recipient_ref" required maxLength={180}/></label>}
        <label>{t("Authorized limits · one per line")}<textarea name="scope" required/></label>
      </>}
      {(draft||k==="grant")&&<>
        <label>{t("Starts · local time")}<input type="datetime-local" name="starts_at" required={!draft} defaultValue={local(start)}/></label>
        <label>{t("Ends · local time")}<input type="datetime-local" name="ends_at" required={!draft} defaultValue={local(end)}/></label>
      </>}
      {draft&&<label>{t("Dictionary")}<select name="dictionary_version_id" defaultValue={d.edition?.id??""}>
        <option value="">{t("Select later")}</option>{d.edition&&<option value={d.edition.id}>{t("Published · Revision")} {d.edition.revision}</option>}
      </select></label>}
      {k==="addScope"&&<>
        <label>{t("Assessment authorization")}<select name="authorization_id" required value={permitId??""} onChange={e=>choose(e.target.value)}>
          {permits.map(g=><option key={g.id} value={g.id}>{g.contract_ref} {t("· Revision")} {g.revision}</option>)}
        </select></label>
        <fieldset key={permitId}><legend>{t("Included limits")}</legend>
          {selected?.scope?.map(label=><div key={label}><label className="activeField"><input type="checkbox" name="limits" value={label}
            defaultChecked={d.scope ? d.scope.limits.includes(label) : selected.scope?.length===1}/>{label}</label>
          <details open={permitId===d.scope?.authorization_id&&d.scope?.targets?.some(item=>item.limit===label)}>
            <summary>{t("Authorized IP addresses and ports")} · <bdi>{label}</bdi></summary>
            <label>{t("Optional · one IP or CIDR per line followed by comma-separated ports")}
              <textarea dir="ltr" name={"targets:"+label} placeholder="192.0.2.0/24 80,443"
                defaultValue={permitId===d.scope?.authorization_id?d.scope?.targets?.filter(item=>item.limit===label)
                  .map(item=>item.address+" "+item.ports.join(",")).join("\n"):""}/>
            </label>
          </details></div>)}
        </fieldset>
        <label>{t("Exclusions · one per line")}<textarea name="exclusions" defaultValue={d.scope?.exclusions.join("\n")}/></label>
      </>}
      {assigning&&<label>{t("New")} {t(k)}<select name="account_id" required>
        {d.people.filter(p=>p.is_active&&p.role===k).map(p=><option key={p.id} value={p.id}>{p.display_name} · {p.login}</option>)}
      </select>{t("Each assignment ends the previous period for this role.")}</label>}
      {k==="activate"&&<p>{t("Activate")} {j?.name} {t("with scope revision")} {d.scope?.revision} {t("and dictionary revision")} {d.edition?.revision}{t("? The draft will be locked.")}</p>}
      {k==="revoke"&&<p>{t("Revoke")} {grant?.contract_ref} {t("· Revision")} {grant?.revision}{t("? Access based on this authorization will end immediately.")}</p>}
      {(assigning||k==="revoke"||k==="cancelEngagement")&&<label>{t("Reason")}<textarea name="reason" required maxLength={4000}/></label>}
      {error&&<p role="alert">{typeof error==="string"?t(error):<>{t("Check")} <bdi>{t(error.field)}</bdi> {t("and try again.")}</>}</p>}
      {uncertain?<button type="button" disabled={busy} onClick={()=>check(uncertain)}>{t("Check outcome")}</button>:
        <button type="submit" className={k==="revoke"||k==="cancelEngagement"?"danger":"primary"} disabled={busy}>{busy?t("Saving…"):t(actions[k])}</button>}
    </form>
  </dialog>;
}
