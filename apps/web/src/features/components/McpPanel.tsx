import {useState,type FormEvent} from "react";
import {ChevronDown,RefreshCw,ShieldCheck,Circle,CircleCheck} from "lucide-react";
import type {IssuedMcpGrant,McpSettings,McpInput,McpGrant as Grant,McpResource as Resource} from "../../../../../docs/api/contracts";
import {formatCount,formatTimestamp as date,useText} from "../../locale";
import {api,explain,Fault} from "../access/api";
import {useResult} from "../findings/data";

type Write={path:string;body:object;key:string};
const labels:Record<Resource,string>={outcome:"Reading summary",findings:"Findings by severity and verdict"};
const resourceKeys=Object.keys(labels) as Resource[];
const states:Record<Grant["state"],string>={probe:"Testing host",verified:"Host verified",active:"Active",
  expired:"Expired",revoked:"Revoked",blocked:"Blocked"};
const outcome={unique:"Unique records",repeated:"Repeated records",context:"Context only",rejected:"Rejected records"};
const severity={critical:"critical",high:"high",medium:"medium",low:"low",info:"info",unknown:"unknown"};
const verdict={pending:"pending",potential:"potential",confirmed:"confirmed",false_positive:"False positive",inconclusive:"inconclusive"};

// Render only the fixed numeric fields, even if the host supplies extra keys.
function Counts<K extends string>({names,values}:{names:Record<K,string>;values:Record<K,number|null>}){
  const t=useText();
  return <dl className="mcpCounts">{(Object.keys(names) as K[]).map(k=>{
    const n=values[k];
    return <div key={k}><dt>{t(names[k])}</dt><dd>{typeof n==="number"&&Number.isSafeInteger(n)&&n>=0?formatCount(n):"—"}</dd></div>;
  })}</dl>;
}

function sampleTotal<K extends string>(names:Record<K,string>,values:Record<K,number>){
  const cells=(Object.keys(names) as K[]).map(k=>values[k]);
  return cells.every(n=>Number.isSafeInteger(n)&&n>=0)?formatCount(cells.reduce((sum,n)=>sum+n,0)):"—";
}

function ProbeForm({data,locked,issue}:{data:McpSettings;locked:boolean;issue:(input:McpInput)=>void}){
  const t=useText();
  const [resources,choose]=useState<Resource[]>(["outcome"]);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    if(!locked&&resources.length)issue({period_id:String(form.get("period_id")),minutes:Number(form.get("minutes")) as McpInput["minutes"],resources:resourceKeys.filter(k=>resources.includes(k))});
  }
  return <div className="mcpSetup">
    <form onSubmit={submit}>
      <fieldset disabled={locked||!data.assignments.length}>
        <label>{t("Reviewer and engagement")}
          <select required name="period_id">
            <option value="">{t("Choose an assignment")}</option>
            {data.assignments.map(a=><option key={a.period_id} value={a.period_id}>{a.display_name} · {a.reference} · {a.period_id.slice(0,8)}</option>)}
          </select>
        </label>
        <label>{t("Duration (minutes)")}
          <select name="minutes">{[15,30,60].map(n=><option key={n}>{n}</option>)}</select>
        </label>
        {resourceKeys.map(key=><label key={key} className="cpSwitch">
          <input type="checkbox" value={key} checked={resources.includes(key)} onChange={e=>
            choose(e.target.checked?[...resources,key]:resources.filter(x=>x!==key))}/>
          {t(labels[key])}
        </label>)}
        <button data-mcp-issue className="primary" disabled={!resources.length}>{t("Issue test token")}</button>
      </fieldset>
      <small>{t("Activation freezes the counts. Small groups or changes can hide an entire summary.")}</small>
      {!data.assignments.length&&<small>{t("An active reviewer assignment is required.")}</small>}
    </form>
    <div className="mcpPreview" data-mcp-preview>
      <strong>{t("Synthetic sample")}</strong>
      <small>{t("Only counts are shared. Files, addresses, names and notes stay in Kashif.")}</small>
      {!resources.length&&<p>{t("Select at least one resource.")}</p>}
      {resources.includes("outcome")&&<>
        <strong>{t("Input records")} · {sampleTotal(outcome,data.example.outcome)}</strong>
        <Counts names={outcome} values={data.example.outcome}/>
        <small>{t("Unique records can include hosts and services. Check their sources in Evidence.")}</small>
      </>}
      {resources.includes("findings")&&<>
        <strong data-mcp-total>{t("Distinct findings")} · {sampleTotal(severity,data.example.findings.severity)}</strong>
        <small>{t("Severity and verdict describe the same findings. Count each finding once.")}</small>
        <strong data-mcp-severity>{t("Severity")}</strong><Counts names={severity} values={data.example.findings.severity}/>
        <strong>{t("Verdict")}</strong><Counts names={verdict} values={data.example.findings.verdict}/>
      </>}
    </div>
  </div>;
}

function Host({row,ready,locked,write}:{row:Grant;ready:boolean;locked:boolean;write:(path:string,body:object)=>void}){
  const t=useText();
  const [reviewed,confirm]=useState(false);
  const live=row.state!=="revoked"&&row.state!=="expired";
  const verified=row.state==="verified"&&row.read_tested&&row.host&&row.host_version&&row.protocol;
  const base="mcp/"+row.id;
  const checks=[
    [t("Host identified"),!!(row.host&&row.host_version&&row.protocol)],
    [t("Sample read"),row.read_tested],
    [t("Cancellation checked"),row.state==="active"||row.state==="verified"]
  ] as const;
  return <article className="mcpHost" data-mcp-state={row.state}>
    <header className="cpLine">
      <strong><bdi>{row.display_name}</bdi> · <bdi>{row.reference}</bdi></strong>
      <span className="cpTag" data-health={row.state==="active"?"ready":row.state==="blocked"?"unavailable":undefined}>{t(states[row.state])}</span>
    </header>
    <span>{row.resources.map(key=>t(labels[key])).join(" · ")}</span>
    <small>{t("Grant ID")} · <bdi>{row.id}</bdi></small>
    <small>{t("Expires")} · {date(row.expires_at)} · {t("Last used")} · {row.last_used_at?date(row.last_used_at):t("Never used")}</small>
    {row.host&&<strong><bdi>{row.host}</bdi> · <bdi>{row.host_version}</bdi> · {t("Protocol")} <bdi>{row.protocol}</bdi></strong>}
    {live&&row.state!=="blocked"&&<ol className="mcpChecks" data-mcp-read={row.read_tested||undefined}>
      {checks.map(([name,done])=><li key={name} data-done={done}>
        {done?<CircleCheck aria-hidden/>:<Circle aria-hidden/>}{name}
        <span>{done?t("Complete"):t("Pending")}</span>
      </li>)}
    </ol>}
    {row.state==="probe"&&<p>{t("List resources in the local host, read a sample, then cancel a second read while it is pending. Refresh to check progress.")}</p>}
    {verified&&ready&&<label className="cpSwitch">
      <input type="checkbox" data-mcp-reviewed disabled={locked} checked={reviewed} onChange={e=>confirm(e.target.checked)}/>
      {t("I verified the host and cancellation. The reviewer could explain the sample counts without source data.")}
    </label>}
    {live&&<div className="cpActions">
      {verified&&ready&&<button className="primary" data-mcp-activate disabled={locked||!reviewed}
        onClick={()=>write(base+"/activate",{reviewed:true})}>{t("Activate")}</button>}
      <button data-mcp-stop disabled={locked} onClick={()=>write(base+"/revoke",{})}>{t("Revoke")}</button>
    </div>}
  </article>;
}

function Manager({period}:{period:string}){
  const t=useText();
  const [revision,reload]=useState(0);
  const [issued,show]=useState<IssuedMcpGrant>();
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const [retry,freeze]=useState<Write>();
  const {value:data,failed}=useResult(String(revision),()=>api<McpSettings>("mcp",{period}));
  const locked=busy||!!retry;
  const ready=!!data?.enabled&&data.ready;
  async function write(path:string,body:object,key:string=crypto.randomUUID()){
    if(busy)return;
    wait(true);show(undefined);fail("");
    try{
      const options={period,method:"POST" as const,key,body};
      if(path==="mcp")show(await api<IssuedMcpGrant>(path,options));
      else await api(path,options);
      freeze(undefined);reload(n=>n+1);
    }catch(e){
      const uncertain=!(e instanceof Fault)||e.status>=500||e.problem.code==="pending";
      freeze(uncertain?{path,body,key}:undefined);
      fail(uncertain?"Response not confirmed. Retry the same request to recover its result.":explain(e));
    }finally{wait(false);}
  }
  return <div className="mcpEditor">
    <header className="cpLine">
      <div><strong>{t("Local model")} · <bdi>{data?.model_release}</bdi></strong>
        {data&&<small>{ready?t("Ready"):t("Only synthetic tests are available until the local model is ready.")}</small>}
      </div>
      <button data-mcp-refresh disabled={busy} onClick={()=>reload(n=>n+1)}><RefreshCw/>{t("Refresh")}</button>
    </header>
    {issued&&<div className="mcpPreview">
      <strong>{t("Grant ID")} · <bdi>{issued.id}</bdi></strong>
      {issued.token?<label>{t("Copy this token once into the local host’s secret store. Keep it separate from import credentials.")}
        <input data-mcp-token dir="ltr" autoComplete="off" readOnly value={issued.token} onFocus={e=>e.target.select()}/></label>:
        <p role="status">{t("This grant was issued earlier. If you lost the token, revoke the grant and issue a new one.")}</p>}
      <button data-mcp-dismiss onClick={()=>show(undefined)}>{t("Close")}</button>
    </div>}
    {error&&<p role="alert">{t(error)}</p>}
    {retry&&<button data-mcp-retry disabled={busy} onClick={()=>write(retry.path,retry.body,retry.key)}>{t("Retry same request")}</button>}
    {failed?<p role="alert">{t("Settings unavailable.")}</p>:!data?<p role="status">{t("Loading…")}</p>:<>
      <ProbeForm data={data} locked={locked||!!issued} issue={input=>write("mcp",input)}/>
      {data.grants.map(row=><Host key={row.id} row={row} locked={locked} ready={ready} write={write}/>)}
    </>}
  </div>;
}

// The settings index already checks the manager role. Collapsing clears the one-time secret.
export function McpPanel({period}:{period:string}){
  const t=useText();
  const [open,toggle]=useState(false);
  return <details className="mcpPanel" data-mcp onToggle={e=>toggle(e.currentTarget.open)}>
    <summary><ShieldCheck aria-hidden/><strong>{t("Local MCP grants")}</strong><small>{t("Read only · stdio")}</small><ChevronDown aria-hidden/></summary>
    {open&&<Manager period={period}/>}
  </details>;
}
