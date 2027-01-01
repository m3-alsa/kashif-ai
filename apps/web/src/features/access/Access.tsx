import {Identity} from "./Identity";
import {KashifLogo} from "../../Brand";
import {Language,ThemeToggle,useText} from "../../locale";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { ArrowRight, Fingerprint, FlaskConical, KeyRound, LogOut, Eye, EyeOff } from "lucide-react";
import type { Session } from "../../../../../docs/api/contracts";
import { api, explain, Fault } from "./api";
import { Directory } from "./Directory";
import {Storage} from "../storage/Storage";
import {PlatformSettings} from "../components/PlatformSettings";
import {Components} from "../components/Components";
import {Dashboard} from "./Dashboard";
import {Explorer} from "./Explorer";
import {ConsoleFrame} from "./ConsoleFrame";
import { ReadingLibrary } from "../readers/ReadingLibrary";
import { Engagements } from "../engagements/Engagements";
import {Knowledge} from "../knowledge/Knowledge";
import { DictionaryView } from "../knowledge/Dictionary";
import "./access.css";
import { Composer } from "../composer/Composer";
import { Monitor } from "../monitor/Monitor";
import {Followups} from "../reviews/Followups";
import {Reports} from "../reviews/Reports";
import {Submissions} from "../reviews/Submissions";
import {Training} from "../findings/Training";
import {Results} from "../findings/Results";
import {Assets} from "../assets/Assets";
import {Files} from "../files/Files";
import {ScanTools} from "../scan/ScanTools";
import {Workspace} from "../workspace/Workspace";
import {Live} from "../live/channel";



function Credentials({session, onSuccess}:{session?:Session; onSuccess:(s:Session|null)=>void}) {
  const t=useText();
  const [error,setError] = useState("");
  const [visible,reveal]=useState(false);
  const [busy,setBusy] = useState(false);
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (session) {
        if (fields.confirm !== fields.replacement) return setError("The two passwords do not match.");
        await api("auth/password",{method:"POST",period:session.period_id,version:session.user.version,
          body:{current:fields.current,replacement:fields.replacement}});
        onSuccess(null);
      } else {
        onSuccess(await api<Session>("auth/login",{method:"POST",body:fields}));
      }
    } catch (err) { setError(explain(err)); }
    finally { setBusy(false); }
  }
  return <form className="credentials" onSubmit={submit}>
    <span className="authIcon">{session ? <KeyRound/> : <Fingerprint/>}</span>
    <h1>{session ? t("Change password") : t("Sign in")}</h1>
    <p>{session ? t("Use at least 15 characters. Sign in again after saving.") : t("Use your local kashif AI account.")}</p>
    {session ? <>
      <label>{t("Current password")}<input name="current" type="password" autoComplete="current-password" required maxLength={512}/></label>
      <label>{t("New password")}<input name="replacement" type="password" autoComplete="new-password" minLength={15} maxLength={512} required/></label>
      <label>{t("Confirm password")}<input name="confirm" type="password" autoComplete="new-password" minLength={15} maxLength={512} required/></label>
    </> : <>
      <label>{t("Login")}<input name="login" autoComplete="username" maxLength={150} required autoFocus/></label>
      <div className="loginSecret"><label htmlFor="login-password">{t("Password")}</label>
        <input id="login-password" name="password" type={visible?"text":"password"} autoComplete="current-password" maxLength={512} required/>
        <button type="button" aria-label={visible?t("Hide password"):t("Show password")} onClick={()=>reveal(!visible)}>
          {visible?<EyeOff/>:<Eye/>}</button>
      </div>
    </>}
    {error && <p role="alert">{t(error)}</p>}
    <button type="submit" className="primary" disabled={busy}>{busy?t("Please wait…"):session?t("Change password"):t("Sign in")}<ArrowRight/></button>
  </form>;
}

export function Access() {
  const t=useText();
  const [session,set] = useState<Session|null>();
  const [masked,mask] = useState(false);
  const [notice,show] = useState("");
  const [offline,fail] = useState(false);
  const sequence = useRef(0);
  const peers = useRef<BroadcastChannel|null>(null);
  const {pathname,search} = useLocation();
  const go = useNavigate();
  const pending = useRef(false);
  const retry = useRef<number|undefined>(undefined);
  const failures = useRef(0);

  const invalidate = useCallback(()=>{
    ++sequence.current;
    pending.current = false;
    window.clearTimeout(retry.current);
  },[]);

  // Only the session endpoint can confirm that the browser is signed out.
  // Never retry a write or let a delayed check supersede a login/logout.
  const check = useCallback(async function verify(){
    if (pending.current || document.hidden) return;
    window.clearTimeout(retry.current);
    pending.current = true;
    const id = ++sequence.current;
    try {
      const current = await api<Session>("auth/session");
      if (id!==sequence.current) return;
      if (!current?.period_id || !current.user?.role) throw new Error("Invalid session response");
      set(current);
      show("");
    } catch (e) {
      if (id!==sequence.current) return;
      if (!(e instanceof Fault && e.status===403 && e.problem.code==="sign_in_required")) {
        mask(true);
        fail(true);
        failures.current = Math.min(failures.current+1,4);
        retry.current = window.setTimeout(verify,Math.min(15000,1000*2**failures.current));
        return;
      }
      set(null);
    } finally {
      if (id===sequence.current) pending.current = false;
    }
    failures.current = 0;
    fail(false);
    mask(false);
  },[]);
  useEffect(()=>{
    const channel = new BroadcastChannel("kashif.access");
    // Keep edits mounted but inaccessible until the same period is verified.
    // A different period remounts the console, including its live subscriptions.
    const hide = ()=>{ invalidate(); mask(true); };
    const reload = ()=>{hide(); void check();};
    const visibility = ()=>{ if (document.hidden) hide(); else void check(); };
    peers.current = channel;
    channel.onmessage = reload;
    window.addEventListener("session-ended",reload);
    window.addEventListener("pageshow",reload);
    window.addEventListener("pagehide",hide);
    window.addEventListener("online",reload);
    document.addEventListener("visibilitychange",visibility);
    const timer = setInterval(()=>void check(),15000);
    void check();
    return ()=>{
      invalidate();
      peers.current = null;
      channel.close();
      clearInterval(timer);
      window.removeEventListener("session-ended",reload);
      window.removeEventListener("pageshow",reload);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("online",reload);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[check,invalidate]);

  function transition(next:Session|null, message="") {
    invalidate();
    failures.current = 0;
    set(next); show(message); fail(false); mask(false);
    // Reuse the subscriber so this tab cannot receive its own notification
    // and unmount the first-password form just as the user starts typing.
    peers.current?.postMessage("recheck");
    if (!next) go("/login",{replace:true});
    else if (pathname==="/login") go("/",{replace:true});
  }
  async function logout() {
    try {
      await api("auth/logout",{method:"POST",period:session?.period_id});
      transition(null,"You signed out.");
    } catch { show("Could not confirm sign-out. Check your session."); void check(); }
  }
  const signOut = <button data-logout aria-label={t("Sign out")} title={t("Sign out")} onClick={logout}><LogOut/><span>{t("Sign out")}</span></button>;
  useEffect(()=>{
    if(!session || session.user.must_change_password || pathname==="/password"){
      document.title=(session?t("Change password"):t("Sign in"))+" · kashif AI";
    }
  },[session,pathname,t]);
  const gate = offline ? <div className="light access loading">
    <section className="sessionRetry box">
      <KashifLogo collapsed={false} subtitle={t("Network Security Assessment")}/>
      <h1 role="status">{t("Reconnecting…")}</h1>
      <p>{t("We’ll check your session again automatically. Keep this tab open.")}</p>
      <button type="button" className="primary" data-session-retry onClick={check}>{t("Retry now")}</button>
    </section>
  </div> : masked || session===undefined ? <div className="light access loading" role="status">{t("Checking session…")}</div> : null;
  if (session===undefined) return gate;
  if (!session || session.user.must_change_password || pathname==="/password") {
    return <>{gate}<div className="light access entry" hidden={masked} inert={masked}>
      <Identity/>
      <main>
        <div className="loginBox">
          <div className="entryDisplay"><Language/><ThemeToggle/></div>
          {notice&&<p role="status">{t(notice)}</p>}
          <Credentials key={session?.period_id ?? "guest"} session={session??undefined} onSuccess={s=>transition(s,s?"":"Password changed. Sign in again.")}/>
          <div className="accessLinks">{session ? <>
            {signOut}{!session.user.must_change_password && <Link to="/">{t("Cancel")}</Link>}
          </> : <><Link to="/sample"><FlaskConical/> {t("Sample workspace")}</Link><a href="/design.html">{t("Design preview")}</a><Link to="/readiness">{t("System readiness")}</Link></>}</div>
        </div>
      </main>
    </div></>;
  }
  const manager = session.user.role==="manager";
  const audit = pathname==="/audit";
  const dictionary = pathname==="/dictionary";
  const composer = pathname==="/composer";
  const monitor = pathname==="/monitor";
  const workspace = pathname==="/workspace";
  const components = pathname==="/components";
  const reports = pathname==="/reports";
  const submissions = pathname==="/submissions";
  const findings = pathname==="/findings";
  const assets = pathname==="/assets";
  const files = pathname==="/files";
  // A bare bookmark cannot identify an assignment. Never infer one from the first result.
  const context = new URLSearchParams(search);
  if ((composer||workspace||files||monitor||assets||findings||submissions||reports)&&(!context.get("case")||!context.get("period"))) {
    return <Navigate replace to="/engagements"/>;
  }
  const cases = pathname==="/engagements";
  const readers = pathname==="/integrations"||pathname.startsWith("/integrations/");
  return <>{gate}<div className="light access console" key={session.period_id} hidden={masked} inert={masked}>
    <Live>
    <ConsoleFrame session={session} signOut={signOut}>
      {pathname==="/scan-tools"? <ScanTools session={session}/> :
      pathname==="/settings"? <PlatformSettings session={session}/> : pathname==="/"||pathname==="/login" ? <Dashboard session={session}/> : pathname==="/training" ? <Training/> : pathname==="/api-explorer" ? manager ? <Explorer/> : <p role="alert">{t("Manager access required.")}</p> : pathname==="/storage" ? manager ? <Storage period={session.period_id}/> : <p role="alert">{t("Manager access required.")}</p> : components ? manager ? <Components session={session}/> : <p role="alert">{t("Manager access required.")}</p> :
      pathname==="/followups" ? <Followups session={session}/> : reports ? <Reports role={session.user.role}/> : submissions ? <Submissions role={session.user.role}/> : findings ? <Results analyst={session.user.role==="analyst"}/> : assets ? <Assets analyst={session.user.role==="analyst"}/> : files ? <Files session={session}/> : workspace ? <Workspace session={session}/> : monitor ? <Monitor session={session}/> : composer ? <Composer session={session}/> : readers ? <ReadingLibrary session={session}/> :
      cases ? <Engagements session={session}/> : pathname==="/knowledge" ? <Knowledge session={session}/> : dictionary ? <DictionaryView session={session}/> :
      manager ? <Directory key={pathname} session={session} audit={audit} recheck={check}/> :
      <section className="box"><h1>{t("My account")}</h1><p>{t("Signed in as")} <bdi>{session.user.display_name}</bdi> · {session.user.role}</p>
        <p>{t("Session expires")} {new Date(session.expires_at).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB")}.</p></section>}
    </ConsoleFrame>
    </Live>
  </div></>;
}
