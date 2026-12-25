import {useText} from "../../locale";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useBlocker } from "react-router";
import { BookPlus, Check, PencilLine, Send, X } from "lucide-react";
import { api, explain, Fault } from "../access/api";
import type { Dictionary, Entry, Outcome } from "../../../../../docs/api/contracts";

export type Intent = {kind:"new"} | {kind:"publish"|"add"; edition:Dictionary} |
  {kind:"edit"; edition:Dictionary; item:Entry};

type Props = {
  intent: Intent;
  period: string;
  terms: Entry[];
  close: ()=>void;
  refresh: (id?:string)=>void;
};

function describe(error:Fault) {
  const issue = error.problem.issues?.[0]?.path;
  if (issue==="/alias_of_id") return "Choose a term in this category and revision without creating a circular alias.";
  if (issue==="/normalized_key") return "Choose a unique key within this category.";
  if (issue==="/category") return "Move or unlink the aliases pointing to this term first.";
  if (error.problem.code==="invalid_transition") return "This revision is no longer editable or another draft exists. Reload the dictionary.";
  if (error.problem.code==="version_conflict") return "Someone changed this revision. Copy your edits and reload before trying again.";
  return explain(error);
}

export function TermEditor({intent,period,terms,close,refresh}:Props) {
  const t=useText();
  const modal = useRef<HTMLDialogElement>(null);
  const item = intent.kind==="edit" ? intent.item : undefined;
  const edition = intent.kind!=="new" ? intent.edition : undefined;
  const isTerm = intent.kind==="edit" || intent.kind==="add";
  const publishing = intent.kind==="publish";
  const path = item ? "entries/"+item.id : edition ?
    "dictionaries/"+edition.id+(publishing?"/publish":"/entries") : "dictionaries";
  const action = item ? "editEntry" : isTerm ? "addEntry" : publishing ? "publishDictionary" : "createDictionary";
  const title = item ? "Edit term" : isTerm ? "Add term" : publishing ? "Publish revision" : "New revision";
  const Icon = publishing ? Send : isTerm ? PencilLine : BookPlus;
  const [category,group] = useState(item?.category ?? "");
  const [alias,link] = useState(item?.alias_of_id ?? "");
  const [key,setKey] = useState(item?.normalized_key ?? "");
  const [busy,wait] = useState(false);
  const [dirty,mark] = useState(false);
  const [discard,confirm] = useState(false);
  const [error,show] = useState("");
  const [uncertain,remember] = useState("");
  const blocker = useBlocker(dirty || busy);
  const candidates = terms.filter(t=>t.category===category.trim() && t.id!==item?.id);
  const duplicate = candidates.some(t=>t.normalized_key===key.trim().toLowerCase());
  const leaving = discard || blocker.state==="blocked";
  useEffect(()=>{
    modal.current?.showModal();
    const warn = (event:BeforeUnloadEvent)=>{event.preventDefault(); event.returnValue=true;};
    if (dirty || busy) window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);

  function stay() {
    confirm(false);
    blocker.reset?.();
  }
  function cancel() {
    if (busy) return;
    if (leaving) stay();
    else if (dirty) confirm(true);
    else close();
  }
  function done(id:string) {
    mark(false);
    if (blocker.state==="blocked") blocker.proceed();
    else refresh(isTerm ? undefined : id);
  }
  async function outcome(requestKey:string) {
    wait(true);
    try {
      const result = await api<Outcome>("requests/"+requestKey+"?action="+action,{period});
      if (result.state==="committed" && result.result_ref) done(result.result_ref);
      else if (result.state==="rejected") {remember("");show("Request rejected. Review your changes.");}
      else show("Pending. Check the outcome again.");
    } catch {show("Outcome unknown. Check again before submitting another request.");}
    finally {wait(false);}
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || uncertain || leaving || duplicate) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (!body.alias_of_id) delete body.alias_of_id;
    const requestKey = crypto.randomUUID();
    wait(true); show("");
    try {
      const result = await api<Entry|Dictionary>(path,{period,method:item?"PUT":"POST",body,
        key:requestKey,version:item?.version ?? edition?.version});
      done(result.id);
    } catch (err) {
      if (err instanceof Fault && !["pending","unavailable","internal_error"].includes(err.problem.code)) show(describe(err));
      else {remember(requestKey); await outcome(requestKey);}
    } finally {wait(false);}
  }

  return <dialog className="termEditor" ref={modal} aria-labelledby="term-title" onCancel={e=>{e.preventDefault(); cancel();}}>
    <div className="heading">
      <h2 id="term-title"><Icon/>{t(title)}</h2>
      <button className="icon" aria-label={t("Close")} disabled={busy} onClick={cancel}><X/></button>
    </div>
    {leaving && !busy && <section className="exitEdit">
      <h2>{t("Discard unsaved changes?")}</h2>
      <div className="actions"><button onClick={stay}>{t("Keep editing")}</button>
        <button className="danger" onClick={()=>blocker.state==="blocked"?blocker.proceed():close()}>{t("Discard")}</button></div>
    </section>}
    <form hidden={leaving && !busy} onSubmit={save} onChange={()=>mark(true)}>
      {isTerm ? <>
        <label>{t("Term")}<input name="label" required dir="auto" maxLength={200} defaultValue={item?.label}/></label>
        <div className="pair">
          <label>{t("Category")}<input name="category" required dir="auto" list="categories" maxLength={64}
            value={category} onChange={e=>{group(e.target.value);link("");}}/></label>
          <datalist id="categories">{[...new Set(terms.map(t=>t.category))].map(c=><option key={c} value={c}/>)}</datalist>
          <label>{t("Key")}<input name="normalized_key" required maxLength={180} value={key}
            onChange={e=>setKey(e.target.value)} aria-invalid={duplicate}/></label>
        </div>
        {duplicate && <p role="alert">{t("This category already contains that key.")}</p>}
        <label>{t("Definition")}<textarea dir="auto" name="definition" rows={4} required maxLength={4000} defaultValue={item?.definition}/></label>
        <label>{t("Alias of")}<select name="alias_of_id" value={alias} onChange={e=>link(e.target.value)}>
          <option value="">{t("None · Primary term")}</option>
          {candidates.map(t=><option key={t.id} value={t.id}>{t.label} · {t.normalized_key}</option>)}
        </select></label>
        <p>{t("Aliases must belong to the same category and revision.")}</p>
      </> : <>
        <p>{publishing ? t("Revision ")+edition?.revision+t(" will become read-only. The previous publication stays in history.") :
          t("Start a draft using the latest published terms, if available. The live dictionary stays unchanged.")}</p>
        <label>{t("Reason")}<textarea name="reason" required rows={3} dir="auto" maxLength={4000}/></label>
      </>}
      {error&&<p role="alert">{t(error)}</p>}
      {uncertain ? <button disabled={busy} type="button" onClick={()=>outcome(uncertain)}>{t("Check outcome")}</button> :
      <button type="submit" disabled={busy||duplicate} className="primary"><Check/>{busy?t("Saving…"):item?t("Save changes"):intent.kind==="new"?t("Create draft"):t(title)}</button>}
    </form>
  </dialog>;
}
