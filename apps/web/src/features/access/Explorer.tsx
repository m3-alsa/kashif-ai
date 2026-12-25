import {useEffect,useState} from "react";
import {Link,useSearchParams} from "react-router";
import {Copy,Download,Search} from "lucide-react";
import {api} from "./api";
import "./explorer.css";

type Schema={$ref?:string;type?:string;format?:string;properties?:Record<string,Schema>;items?:Schema;required?:string[];anyOf?:Schema[];enum?:string[]};
type Message={description?:string;content?:Record<string,{schema:Schema}>};
type Operation={operationId:string;summary:string;description:string;tags:string[];parameters?:{
  name:string;in:string;required:boolean;schema:Schema}[];requestBody?:Message;responses:Record<string,Message>;
  "x-roles"?:string[];"x-mounted"?:boolean;security?:Record<string,unknown>[]};
type Contract={openapi:string;info:{version:string};servers:{url:string}[];paths:Record<string,Record<string,Operation>>;
  components:{schemas:Record<string,Schema>}};
const reference=(s:Schema)=>s.$ref?.split("/").pop();
function Kind({s}:{s:Schema}){
  const name=reference(s);
  if(name)return <Link data-api-model={name} to={"?model="+encodeURIComponent(name)}>{name}</Link>;
  if(s.items)return <>Array of <Kind s={s.items}/></>;
  if(s.anyOf&&!s.type)return <>{s.anyOf.map((item,i)=><span key={i}>{i?" or ":""}<Kind s={item}/></span>)}</>;
  return <>{s.enum?.join(" | ")||s.format||s.type||"See schema"}</>;
}
function Fields({model}:{model:Schema}){
  return <div className="axFields">{Object.entries(model.properties??{}).map(([name,s])=>
    <div key={name}><code>{name}</code><span>{model.required?.includes(name)?"Required":"Optional"}</span><span><Kind s={s}/></span></div>)}
    <details><summary>Schema and constraints</summary><pre>{JSON.stringify(model,null,2)}</pre></details></div>;
}

/** Only the manager schema endpoint is fetched. Example operations never receive session data. */
export function Explorer(){
  const [query]=useSearchParams();
  const [spec,set]=useState<Contract>(),[failed,fail]=useState(false),[attempt,retry]=useState(0);
  const [term,search]=useState(""),[verb,filter]=useState(""),[tag,group]=useState("");
  const [copy,label]=useState("");
  useEffect(()=>{
    let active=true;
    fail(false);
    api<Contract>("schema").then(value=>{
      if(!value.paths||!value.components?.schemas||!value.openapi)throw Error();
      if(active)set(value);
    }).catch(()=>{if(active)fail(true);});
    return ()=>{active=false;};
  },[attempt]);
  useEffect(()=>label(""),[query]);
  if(!spec)return failed?<p role="alert">Could not load API contract. <button onClick={()=>retry(x=>x+1)}>Retry</button></p>:<p role="status">Reading API contract…</p>;
  const models=spec.components.schemas;
  const all=Object.entries(spec.paths).flatMap(([path,methods])=>Object.entries(methods)
    .filter(([,o])=>o.operationId).map(([method,o])=>({method:method.toUpperCase(),path,o})));
  const matches=(s:string)=>s.toLowerCase().includes(term.trim().toLowerCase());
  const rows=all.filter(({method,path,o})=>(!verb||method===verb)&&(!tag||o.tags?.includes(tag))
    &&matches([path,o.operationId,o.summary,o.description,o.tags].join(" ")));
  const model=query.get("model"),id=query.get("op");
  const selected=id?all.find(r=>r.o.operationId===id):rows[0];
  const o=selected?.o;
  const target=(spec.servers[0]?.url??"/api/v1")+(selected?.path??"");
  const message=(m:Message,expand=false)=>Object.entries(m.content??{}).map(([type,{schema}])=>{
    if(!schema)return <small key={type}>{type}</small>;
    const name=reference(schema);
    return <div key={type}><small>{type} · </small><Kind s={schema}/>
      {expand&&<Fields model={name?models[name]??schema:schema}/>}</div>;
  });
  return <section className="ax">
    <header><h1>API explorer</h1><small>OpenAPI {spec.openapi} · {spec.info.version} · Read only</small>
      <a href="/api/v1/schema" download="kashif-openapi.json"><Download size={16}/> OpenAPI JSON</a></header>
    <div className="axGrid"><aside>
      <label><Search size={16}/><input type="search" data-api-search aria-label="Search API" placeholder="Path, action or model" value={term} onChange={e=>search(e.target.value)}/></label>
      <div className="axSelect">{[[verb,filter,all.map(r=>r.method),"All methods"],[tag,group,all.flatMap(r=>r.o.tags),"All groups"]].map(([value,change,options,title])=>
        <select key={String(title)} aria-label={String(title)} value={String(value)} onChange={e=>(change as (v:string)=>void)(e.target.value)}>
          <option value="">{String(title)}</option>{[...new Set(options as string[])].sort().map(t=><option key={t}>{t}</option>)}</select>)}</div>
      <nav><b>Operations · {rows.length} / {all.length}</b>
        {rows.map(({path,method,o})=><Link key={o.operationId} data-operation={o.operationId}
          aria-current={!model&&o===selected?.o?"page":undefined} to={"?op="+encodeURIComponent(o.operationId)}>
          <strong data-method={method}>{method}</strong><code>{path}</code></Link>)}
        {!verb&&!tag&&<><b>Data models</b>{Object.keys(models).filter(matches).sort().map(name=>
          <Link key={name} aria-current={name===model?"page":undefined} to={"?model="+encodeURIComponent(name)}>{name}</Link>)}</>}
      </nav>
    </aside>
    <article key={model??o?.operationId}>
      {model?Object.hasOwn(models,model)?<div data-api-model-detail><h2>{model}</h2><Fields model={models[model]}/></div>:<p>Unknown data model.</p>:
        !o?<p>No matching operation.</p>:<div data-api-detail>
        <small>{o.tags?.join(" / ")} · {o["x-mounted"]===true?"Route registered":o["x-mounted"]===false?"Contract only":"Registration unknown"}</small>
        <h2>{o.operationId}</h2><div className="axPath"><strong data-method={selected.method}>{selected.method}</strong><code>{target}</code>
          <button onClick={async()=>{try{await navigator.clipboard.writeText(target);label("Copied");}catch{label("Select path to copy");}}}><Copy size={14}/>{copy||"Copy path"}</button></div>
        <p dir="auto">{o.summary} · {o.description}</p>
        <p>Roles · {o["x-roles"]?.join(", ")||"See contract"} &nbsp; / &nbsp; Authentication · {o.security?.map(s=>Object.keys(s).join(" + ")).join(" or ")||"Public"}</p>
        <h3>Parameters</h3><div className="axFields">{o.parameters?.length?o.parameters.map(p=>
          <div key={p.in+p.name}><code>{p.name}</code><span>{p.in} · {p.required?"required":"optional"}</span><span><Kind s={p.schema}/></span></div>):"None"}</div>
        {o.requestBody&&<><h3>Request body</h3>{message(o.requestBody,true)}</>}
        <h3>Responses</h3>{Object.entries(o.responses).map(([status,r])=>
          <section key={status}><b>{status}</b> <bdi>{r.description}</bdi>{message(r)}</section>)}
        <details><summary>Operation JSON</summary><pre>{JSON.stringify(o,null,2)}</pre></details>
      </div>}
    </article></div>
  </section>;
}
