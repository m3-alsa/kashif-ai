import {useEffect,useRef,useState} from "react";
import {Paintbrush,Save,X} from "lucide-react";
import type {ReportDocument,ReportSection,ReportStyle,ReportTemplate,ReportTemplates,TemplateBrand,TemplateInput} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {useText} from "../../locale";
import {imageData} from "./documentModel";

/** Templates only carry a section outline and approved company-level formatting.
 * Current client content stays in the instance and is never overwritten by template revisions. */
function template(name:string,doc:ReportDocument):TemplateInput{
  const {font,size,margin_mm,page_numbers,company,logo}=doc.style??{};
  const style:TemplateBrand={font,size,margin_mm,page_numbers,company,logo};
  return {name,style,kinds:doc.sections.map(s=>s.kind)};
}

function merge(doc:ReportDocument,choice:ReportTemplate){
  const remaining=doc.sections.slice(),next:ReportSection[]=[];
  for(const kind of choice.kinds){
    const index=remaining.findIndex(s=>s.kind===kind);
    if(index>=0)next.push(...remaining.splice(index,1));
    else next.push({kind,id:crypto.randomUUID(),...(kind==="table"?{rows:[["",""],["",""]]}:{})});
  }
  if(next.length+remaining.length>64)return;
  const {client_logo,header,footer,watermark}=doc.style??{};
  return {...doc,sections:[...next,...remaining],
    style:{...choice.style,client_logo,header,footer,watermark,template_id:choice.id,template_version:choice.version}};
}

type Props={doc:ReportDocument;change:(doc:ReportDocument)=>void;path:string;period:string};
export function DocumentDesign({doc,change,path,period}:Props){
  const t=useText();
  const [catalog,set]=useState<ReportTemplate[]>(),[name,rename]=useState("");
  const [busy,wait]=useState(false),[error,fail]=useState(""),[retry,refresh]=useState(0);
  const [imageErr,imageFail]=useState(false);
  const latest=useRef({doc,change});
  latest.current={doc,change};
  const mounted=useRef(true);
  const pending=useRef({digest:"",key:""});
  const style=doc.style??{};
  function update(values:ReportStyle){
    const {doc:now,change:apply}=latest.current;
    if(mounted.current)apply({...now,style:{...now.style,...values}});
  }
  function report(e:unknown){
    if(e instanceof Fault&&[401,403].includes(e.status))window.dispatchEvent(new Event("live-revoked"));
    fail(e instanceof Fault&&e.status===409?"A newer template exists. Reload before saving.":"Could not load or save templates.");
  }
  useEffect(()=>{
    mounted.current=true;
    let stale=false;
    set(undefined);fail("");
    api<ReportTemplates>(path,{period}).then(r=>{if(!stale)set(r.items);}).catch(e=>{if(!stale)report(e);});
    return ()=>{mounted.current=false;stale=true;};
  },[path,period,retry]);
  async function upload(key:"logo"|"client_logo",file:File){
    wait(true);imageFail(false);
    try{update({[key]:await imageData(file)});}
    catch{imageFail(true);}
    finally{wait(false);}
  }
  const matching=catalog?.find(row=>row.name.toLowerCase()===name.trim().toLowerCase());
  async function publish(){
    if(!catalog||!name.trim()||busy)return;
    const body=template(name.trim(),doc),version=matching?.version??0;
    const digest=JSON.stringify({body,version});
    if(pending.current.digest!==digest)pending.current={digest,key:crypto.randomUUID()};
    wait(true);fail("");
    try{
      const result=await api<ReportTemplates>(path,{period,key:pending.current.key,version,method:"POST",body});
      if(mounted.current)set(result.items);
    }catch(e){if(mounted.current)report(e);}
    finally{wait(false);}
  }
  return <>
    <h3>{t("Page design")}</h3>
    {style.template_version&&<small data-template-version={style.template_version}>{t("Template version")} · {style.template_version}</small>}
    <label>{t("Font")}
      <select data-style="font" value={style.font??"Arial"} onChange={e=>update({font:e.target.value as ReportStyle["font"]})}>
        {["Arial","Calibri","Tahoma","Times New Roman"].map(f=><option key={f}>{f}</option>)}
      </select>
    </label>
    {([["size","Font size (pt)",9,18,11],["margin_mm","Margins (mm)",10,35,20]] as const).map(([key,label,min,max,base])=>
      <label key={key}>{t(label)} · {style[key]??base}
        <input data-style={key} type="range" min={min} max={max} value={style[key]??base} onChange={e=>update({[key]:Number(e.target.value)})}/>
      </label>)}
    <label className="docCheck"><input data-style="page_numbers" type="checkbox" checked={style.page_numbers!==false}
      onChange={e=>update({page_numbers:e.target.checked})}/>{t("Page numbers")}</label>
    {([["company","Organization"],["header","Page header"],["footer","Page footer"],["watermark","Watermark"]] as const)
      .map(([key,label])=><label key={key}>{t(label)}
        <input data-style={key} value={style[key]??""} maxLength={120} onChange={e=>update({[key]:e.target.value})}/>
      </label>)}
    {([["logo","Organization logo"],["client_logo","Client logo"]] as const).map(([key,label])=>
      <div className="docLogo" key={key}>
        <label>{t(label)}
          <input type="file" data-style={key} accept="image/png,image/jpeg" disabled={busy} onChange={e=>{
            const file=e.target.files?.[0];e.target.value="";if(file)void upload(key,file);
          }}/>
        </label>
        {style[key]&&<button disabled={busy} onClick={()=>update({[key]:undefined})}><X/>{t("Remove logo")}</button>}
      </div>)}
    <small>{t("PNG or JPEG · up to 32 KiB and 2048 pixels per side")}</small>
    {imageErr&&<small role="alert">{t("Image rejected. Check its format and size.")}</small>}
    <h3>{t("Organization templates")}</h3>
    <small>{t("Saves company branding, typography and section order only. Keep client information out of the name and branding.")}</small>
    {error?<p role="alert">{t(error)} <button onClick={()=>refresh(retry+1)}>{t("Reload")}</button></p>:
      !catalog?<p role="status">{t("Loading…")}</p>:<>
        <label>{t("Template name")}
          <input data-brand-name="" value={name} maxLength={80} onChange={e=>rename(e.target.value)}/>
        </label>
        <button data-save-brand="" disabled={busy||!name.trim()||(!matching&&catalog.length>=64)} onClick={publish}>
          <Save/>{matching?t("Save new version"):t("Save template")}</button>
        {catalog.map(entry=><button key={entry.id} data-use-brand={entry.version} disabled={busy} onClick={()=>{
          const next=merge(doc,entry);
          if(!next){fail("Template would exceed the section limit.");return;}
          change(next);rename(entry.name);
        }}><Paintbrush/><span>{entry.name} · {entry.version}</span></button>)}
      </>}
  </>;
}
