import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Pencil, Search, UserPlus, X } from "lucide-react";
import type { Account, AccountPage, AuditPage, Outcome, Session } from "../../../../../docs/api/contracts";
import { api, explain, Fault } from "./api";

type Props = { session:Session; audit:boolean; recheck:()=>void };

function Editor({item,session,close,done}:{item:Account|null;session:Session;close:()=>void;done:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error,show] = useState("");
  const [busy,wait] = useState(false);
  const [uncertain,setKey] = useState("");
  const operation = item?"updateAccount":"createAccount";
  const period = session.period_id;
  useEffect(()=>{dialog.current?.showModal();},[]);

  async function status(key:string) {
    wait(true);
    try {
      const outcome = await api<Outcome>("requests/"+key+"?action="+operation,{period});
      if (outcome.state==="committed") done();
      else if (outcome.state==="rejected") { setKey(""); show("Request rejected. Review the changes."); }
      else show("Pending. Check the outcome again.");
    } catch { show("Outcome unknown. Review accounts before making another change."); }
    finally {wait(false);}
  }
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || uncertain) return;
    const data = new FormData(e.currentTarget);
    const key = crypto.randomUUID();
    const body = item ? {display_name:data.get("display_name"),is_active:data.has("is_active"),reason:data.get("reason")} :
      Object.fromEntries(data);
    wait(true);
    try {
      await api<Account>(item?"accounts/"+item.id:"accounts",{
        method:item?"PUT":"POST", period,version:item?.version,body,key,
      });
      done();
    } catch (err) {
      if (err instanceof Fault && !["unavailable","internal_error","pending"].includes(err.problem.code)) show(explain(err));
      else {setKey(key); await status(key);}
    } finally {wait(false);}
  }
  return <dialog ref={dialog} aria-labelledby="edit-heading" onCancel={e=>{e.preventDefault(); if(!busy)close();}}>
    <div className="heading"><h2 id="edit-heading">{item?"Edit account":"New account"}</h2>
      <button className="icon" disabled={busy} aria-label="Close editor" onClick={close}><X/></button></div>
    <form onSubmit={save}>
      {item ? <p><bdi>{item.login}</bdi> · {item.role}</p> :
      <label>Login<input name="login" maxLength={150} autoComplete="off" required/></label>}
      <label>Display name<input name="display_name" dir="auto" defaultValue={item?.display_name} required maxLength={180}/></label>
      {item ? <>
        <label className="activeField"><input type="checkbox" name="is_active" defaultChecked={item.is_active}/>Active account</label>
        <label>Reason for change<textarea name="reason" dir="auto" rows={3} maxLength={4000} required/></label>
        <p>Disabling an account ends its session.</p>
      </> : <>
        <label>Role<select name="role"><option value="analyst">Analyst</option><option value="reviewer">Reviewer</option>
          <option value="manager">Manager</option></select></label>
        <label>Temporary password<input name="temporary_password" type="password" minLength={15} maxLength={512} required autoComplete="new-password"/></label>
        <p>Use at least 15 characters. The user must change it at first sign-in.</p>
      </>}
      {error && <p role="alert">{error}</p>}
      {uncertain ? <button type="button" disabled={busy} onClick={()=>status(uncertain)}>Check outcome</button> :
        <button className="primary" type="submit" disabled={busy}>{item?"Save changes":"Create account"}</button>}
    </form>
  </dialog>;
}

export function Directory({session,audit,recheck}:Props) {
  const [editor,edit] = useState<Account|null>();
  const [result,set] = useState<AccountPage|AuditPage>();
  const [term,search] = useState("");
  const [query,filter] = useState("");
  const [history,move] = useState<string[]>([]);
  const [error,show] = useState("");
  const [revision,reload] = useState(0);
  const cursor = history.at(-1);
  useEffect(()=>{
    let current=true;
    const params = new URLSearchParams({limit:"12"});
    if (cursor) params.set("cursor",cursor);
    if (query) params.set("q",query);
    set(undefined); show("");
    api<AccountPage|AuditPage>((audit?"audit?":"accounts?")+params)
      .then(data=>{ if(current) set(data); })
      .catch(e=>{ if(current) show(explain(e)); });
    return ()=>{current=false;};
  },[cursor,query,audit,revision]);
  function refresh() { move([]); reload(n=>n+1); }
  return <>
    <div className="heading">
      <div className="title"><h1>{audit?"Audit log":"Accounts"}</h1>
        {result&&<span className="total">{result.total}</span>}</div>
      {!audit&&<button className="primary" data-create onClick={()=>edit(null)}><UserPlus/>New account</button>}
    </div>
    <section className="tablePanel">
      {!audit&&<form className="toolbar" onSubmit={e=>{e.preventDefault();filter(term.trim());refresh();}}>
        <label className="search"><Search/><input aria-label="Search accounts" placeholder="Login or display name"
          type="search" value={term} maxLength={120} onChange={e=>search(e.target.value)}/></label>
        <button type="submit">Search</button>
      </form>}
      {error ? <div className="empty"><p role="alert">{error}</p><button onClick={refresh}>Reload</button></div> :
       !result ? <div className="empty" role="status">Loading…</div> : <>
        <div className="scroll"><table>
          <thead><tr>{(audit?["Action","Time (UTC)","Actor ID","Result","Reason"]:["Name","Login","Role","Status","Edit"])
            .map(label=><th key={label}>{label}</th>)}</tr></thead>
          <tbody>{result.items.map(row=>"action" in row?
            <tr key={row.id}><td>{row.action}</td><td>{row.occurred_at.slice(0,19).replace("T"," ")}</td>
              <td>{row.actor_id||"—"}</td><td>{row.result}</td><td>{row.reason_code||"—"}</td></tr>:
            <tr key={row.id}><td><strong><bdi>{row.display_name}</bdi></strong>{row.id===session.user.id&&<small>Current account</small>}</td>
              <td><bdi>{row.login}</bdi></td><td>{row.role}</td><td><span className={"state "+(row.is_active?"Resolved":"In")}>
                <i/>{row.is_active?"Active":"Disabled"}</span></td>
              <td><button className="icon" aria-label={"Edit "+row.login} onClick={()=>edit(row)}><Pencil/></button></td></tr>)}</tbody>
        </table></div>
        {!result.items.length&&<p className="empty">No matches</p>}
        <div className="pagination"><span>Page {history.length+1}</span><div>
          <button aria-label="Previous page" disabled={!cursor} onClick={()=>move(history.slice(0,-1))}><ChevronLeft/></button>
          <button aria-label="Next page" disabled={!result.next_cursor} onClick={()=>move([...history,result.next_cursor!])}><ChevronRight/></button>
        </div></div>
      </>}
    </section>
    {editor!==undefined&&<Editor item={editor} session={session} close={()=>edit(undefined)}
      done={()=>{edit(undefined); refresh(); recheck();}}/>}
  </>;
}
