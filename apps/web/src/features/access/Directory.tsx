import {RowLimit} from "../tables/Paging";
import {cursorPage} from "../tables/cursor";
import {RecordTitle} from "../SectionTitle";
import {useText} from "../../locale";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, ClipboardCheck, Eye, EyeOff, History, Pencil, RefreshCw, Search,
  ShieldCheck, UserPlus, Users, X } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router";
import { Metric, State } from "../shell/RecordControls";
import { useLeaveGuard } from "../reviews/ReviewPanel";
import "./directory.css";
import type { Account, AccountPage, AuditPage, Outcome, Session } from "../../../../../docs/api/contracts";
import { api, explain, Fault } from "./api";

type Props = { session:Session; audit:boolean; recheck:()=>void };

function Editor({item,session,close,done}:{item:Account|null;session:Session;close:()=>void;done:()=>void}) {
  const t=useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error,show] = useState("");
  const [busy,wait] = useState(false);
  const [uncertain,setKey] = useState("");
  const [dirty,mark] = useState(false);
  const [visible,reveal] = useState(false);
  const [role,choose] = useState<Account["role"]>("analyst");
  useLeaveGuard(busy,dirty);
  function dismiss(){
    if(!busy&&(!dirty||window.confirm(t("Discard unsaved changes?"))))close();
  }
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
    const body = item ? {...Object.fromEntries(data),is_active:data.has("is_active")} : Object.fromEntries(data);
    wait(true); reveal(false);
    try {
      await api<Account>(item?"accounts/"+item.id:"accounts",{
        method:item?"PUT":"POST", period,version:item?.version,body,key,
      });
      done();
    } catch (err) {
      if (err instanceof Fault && !["unavailable","internal_error","pending"].includes(err.problem.code)) {
        const disablingManager=item?.role==="manager"&&item.is_active&&!data.has("is_active");
        show(explain(err,disablingManager?"disable-manager":undefined));
      }
      else {setKey(key); await status(key);}
    } finally {wait(false);}
  }
  return <dialog className="employeeEditor" ref={dialog} aria-labelledby="edit-heading" onCancel={e=>{e.preventDefault(); dismiss();}}>
    <div className="heading"><h2 id="edit-heading">{item?t("Edit employee"):t("New employee")}</h2>
      <button className="icon" disabled={busy} aria-label={t("Close editor")} onClick={dismiss}><X/></button></div>
    <form onSubmit={save} onChange={()=>mark(true)}>
      <fieldset disabled={busy||!!uncertain}>
      {item ? <p className="fixedRole"><bdi>@{item.login}</bdi> · {t(item.role)} {t("· fixed role")}</p> :
      <label>{t("Login")}<input name="login" maxLength={150} autoComplete="off" required/></label>}
      <label>{t("Display name")}<input name="display_name" dir="auto" defaultValue={item?.display_name} required maxLength={180}/></label>
      <div className="staffContacts">
        <label>{t("Phone")}<input dir="ltr" name="phone" type="tel" autoComplete="off" maxLength={32} defaultValue={item?.phone}
          placeholder="+1 202 555 0101"/></label>
        <label>{t("Work email")}<input name="email" type="email" autoComplete="off" maxLength={254}
          defaultValue={item?.email} placeholder="name@example.org"/></label>
      </div>
      <label>{t("Digital address")}<input dir="auto" name="digital_address" autoComplete="off" maxLength={180}
        defaultValue={item?.digital_address} placeholder={t("Professional handle or address")}/></label>
      {item ? <>
        <label className="activeField"><input type="checkbox" name="is_active" defaultChecked={item.is_active}/>{t("Active account")}</label>
        <label>{t("Reason for change")}<textarea name="reason" dir="auto" rows={3} maxLength={4000} required/></label>
        <p>{t("Disabling an account ends its session.")}</p>
      </> : <>
        <label>{t("Role")}<select name="role" value={role} onChange={e=>choose(e.target.value as Account["role"])}><option value="analyst">{t("Analyst")}</option><option value="reviewer">{t("Reviewer")}</option>
          <option value="manager">{t("Manager")}</option></select></label>
        <p>{role==="manager"?t("Manages staff, engagements and backups."):role==="analyst"?
          t("Works on assigned tasks, evidence and findings."):t("Reviews assigned submissions and requests corrections.")}</p>
        <div><label htmlFor="initial-password">{t("Temporary password")}</label>
          <div className="initialSecret"><input id="initial-password" name="temporary_password" type={visible?"text":"password"}
            minLength={15} maxLength={512} required autoComplete="new-password"/>
            <button type="button" aria-label={visible?t("Hide password"):t("Show password")} onClick={()=>reveal(!visible)}>
              {visible?<EyeOff/>:<Eye/>}</button></div>
        </div>
        <p>{t("Use at least 15 characters. The user must change it at first sign-in.")}</p>
      </>}
      </fieldset>
      {error && <p role="alert">{t(error)}</p>}
      <div className="editorActions"><button type="button" disabled={busy} onClick={dismiss}>{t("Cancel")}</button>
      {uncertain ? <button type="button" disabled={busy} onClick={()=>status(uncertain)}>{t("Check outcome")}</button> :
        <button className="primary" type="submit" disabled={busy}>{item?t("Save changes"):t("Create account")}</button>}</div>
    </form>
  </dialog>;
}

const roles = [
  ["total","All employees",Users,"Low"],
  ["manager","Managers",ShieldCheck,"Violet"],
  ["analyst","Analysts",Search,"Medium"],
  ["reviewer","Reviewers",ClipboardCheck,"Green"],
] as const;

export function Directory(props:Props){
  const [params,update]=useSearchParams();
  const {audit}=props;
  const [term,search]=useState("");
  const [query,filter]=useState("");
  const role=params.get("role")||"";
  const status=params.get("status")||"";
  const account=audit?params.get("account_id"):null;
  const [revision,reload]=useState(0);
  const [notice,announce]=useState("");
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>announce(""),5000);
    return ()=>clearTimeout(timer);
  },[notice,revision]);
  const filters=new URLSearchParams();
  if(account)filters.set("account_id",account);
  if(!audit){
    if(role)filters.set("role",role);
    if(status)filters.set("status",status);
    if(query)filters.set("q",query);
  }
  function change(key:string,value:string){
    const next=new URLSearchParams(params);
    if(value)next.set(key,value);else next.delete(key);
    update(next);
  }
  function clear(){
    search("");filter("");update({});
  }
  // A page cursor belongs to one filter set. Never send it after Back or a filter change.
  return <Records key={filters.toString()+":"+revision} {...props} filters={filters} change={change}
    term={term} search={value=>{search(value);if(!value)filter("");}} apply={()=>filter(term.trim())} reset={clear} notice={notice}
    refresh={(message="")=>{announce(message);reload(n=>n+1);}}/>;
}

type ListProps=Props & {
  filters:URLSearchParams;change:(field:string,value:string)=>void;term:string;search:(term:string)=>void;
  apply:()=>void;reset:()=>void;notice:string;refresh:(message?:string)=>void;
};

function Records({session,audit,recheck,filters,change,term,search,apply,reset,notice,refresh}:ListProps) {
  const t=useText();
  const [editor,edit] = useState<Account|null>();
  const [result,set] = useState<AccountPage|AuditPage>();
  const [history,move] = useState<string[]>([]);
  const [size,resize]=useState(20);
  const [error,show] = useState("");
  const cursor = history.at(-1);
  const subject=filters.get("account_id");
  const {state}=useLocation();
  const subjectLabel=state?.id===subject&&typeof state?.name==="string"?state.name:subject;
  const request=filters.toString();
  const counts=result&&"counts" in result?result.counts:undefined;
  useEffect(()=>{
    let current=true;
    const params = new URLSearchParams(request);
    set(undefined); show("");
    cursorPage(size,cursor,(limit,after)=>{
      params.set("limit",String(limit));
      if(after)params.set("cursor",after);
      return api<AccountPage|AuditPage>((audit?"audit?":"accounts?")+params);
    },()=>current,audit)
      .then(data=>{ if(current) set(data); })
      .catch(e=>{ if(current) show(explain(e)); });
    return ()=>{current=false;};
  },[cursor,request,audit,size]);

  return <div className="adminDesk">
    <RecordTitle area={audit?"audit":"accounts"} title={audit?t("Audit log"):t("Employees")} count={result?.total}>
      <div className="actions">
        {audit?<Link className="button" to="/accounts"><Users/>{t("Employees")}</Link>:<>
          <Link className="button" to="/audit"><History/>{t("Audit log")}</Link>
          <button className="primary" data-create onClick={()=>edit(null)}><UserPlus/>{t("New employee")}</button>
        </>}
      </div>
    </RecordTitle>
    {!audit&&<div className="stats adminStats" aria-label={t("Directory totals by role")}>
      {roles.map(([key,label,icon,tone])=>{
        const value=key==="total"?"":key;
        return <Metric key={key} icon={icon} label={t(label)} tone={tone} value={counts?.[key]??"—"}
          selected={(filters.get("role")||"")===value} onClick={()=>change("role",value)}>
          {counts&&counts.total>0&&<progress aria-label={t(label)} max={counts.total} value={counts[key]}/>}
          {key==="total"&&counts&&<small>{counts.active} {t("active ·")} {counts.disabled} {t("disabled")}</small>}
        </Metric>;
      })}
    </div>}
    {notice&&<div className="staffNotice" role="status">{t(notice)}</div>}
    <section className="tablePanel">
      {audit?<div className="toolbar">
        {subject?<><span>{t("Actions by or affecting")} <bdi title={subject??undefined}>{subjectLabel}</bdi></span>
          <Link to="/audit">{t("Show all events")}</Link></>:<strong>{t("All events")}</strong>}
        <button className="icon" aria-label={t("Refresh log")} onClick={()=>refresh()}><RefreshCw/></button>
      </div>:<form className="toolbar" onSubmit={e=>{e.preventDefault();apply();}}>
        <div className="staffTabs" role="group" aria-label={t("Account status")}>
          {["","active","disabled"].map(value=><button key={value} type="button" data-status={value}
            aria-pressed={(filters.get("status")||"")===value} onClick={()=>change("status",value)}>{t(value||"All")}</button>)}
        </div>
        <label className="search"><Search/><input aria-label={t("Search accounts")} placeholder={t("Name, login or contact")}
          type="search" value={term} maxLength={120} onChange={e=>search(e.target.value)}/></label>
        <button type="submit">{t("Search")}</button>
        {!!request&&<button type="button" onClick={reset}>{t("Clear all")}</button>}
        <button type="button" className="icon" aria-label={t("Refresh employees")} onClick={()=>refresh()}><RefreshCw/></button>
      </form>}
      {error ? <div className="empty"><p role="alert">{t(error)}</p><button onClick={()=>refresh()}>{t("Reload")}</button></div> :
       !result ? <div className="empty" role="status">{t("Loading…")}</div> : <>
        <div className="scroll"><table className="k-table" aria-label={audit?t("Audit events"):t("Employees")}>
          <thead><tr>{(audit?["Action","Time (UTC)","Performed by","Result","Reason"]:["Employee","Contact","Role","Status","Actions"])
            .map(label=><th key={label}>{t(label)}</th>)}</tr></thead>
          <tbody>{result.items.map(row=>"action" in row?
            <tr key={row.id}><td><strong className="auditAction"><History/>{row.action}</strong>
              {row.account_ref&&<small>{t("Account ·")} {row.account_ref}</small>}</td>
              <td><time dateTime={row.occurred_at}>{row.occurred_at.slice(0,19).replace("T"," ")}</time></td>
              <td><bdi>{row.actor_name||"—"}</bdi>{row.actor_id&&<small>{row.actor_id}</small>}</td>
              <td><State value={row.result}/></td><td>{row.reason_code||"—"}</td></tr>:
            <tr key={row.id}><td><div className="staffName">
              <span aria-hidden="true" className={row.role}>{row.display_name.trim().split(/\s+/).slice(0,2).map(n=>Array.from(n)[0]).join("").toUpperCase()}</span>
              <div><strong><bdi>{row.display_name}</bdi></strong><small>@<bdi>{row.login}</bdi></small>{row.id===session.user.id&&<small>{t("Current account")}</small>}</div>
            </div></td><td className="contactCell">
              <bdi>{row.email||row.digital_address||row.phone||"—"}</bdi>
              {row.phone&&(row.email||row.digital_address)&&<small>{row.phone}</small>}
              {row.email&&row.digital_address&&<small><bdi>{row.digital_address}</bdi></small>}</td><td><span className={"staffRole "+row.role}>{t(row.role)}</span></td>
              <td><State value={row.is_active?"Active":"Disabled"}/></td>
              <td><div className="actions">
                <button className="icon" title={t("Edit employee")} aria-label={t("Edit")+" "+row.login} onClick={()=>edit(row)}><Pencil/></button>
                <Link className="icon" title={t("View activity")} aria-label={t("Activity for")+" "+row.login}
                  to={"/audit?account_id="+row.id} state={{id:row.id,name:row.display_name}}><History/></Link>
              </div></td></tr>)}</tbody>
        </table>
        {!result.items.length&&<p className="empty">{t("No matches")}</p>}</div>
        <div className="pagination"><span>{result.total} {audit?t("events"):t("employees")} {t("· Page")} {history.length+1}</span><div>
          <RowLimit size={size} onChange={n=>{move([]);resize(n);}}/>
          <button aria-label={t("Previous page")} disabled={!cursor} onClick={()=>move(history.slice(0,-1))}><ChevronLeft/></button>
          <button aria-label={t("Next page")} disabled={!result.next_cursor} onClick={()=>move([...history,result.next_cursor!])}><ChevronRight/></button>
        </div></div>
      </>}
    </section>
    {editor!==undefined&&<Editor item={editor} session={session} close={()=>edit(undefined)}
      done={()=>{edit(undefined); refresh((editor?"Employee updated.":"Employee created.")+(request?" Filters remain applied.":"")); recheck();}}/>}
  </div>;
}
