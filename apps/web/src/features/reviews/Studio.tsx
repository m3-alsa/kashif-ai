import {useEffect,useRef,useState} from "react";
import {ArrowDownToLine,Check,FileUp,List,ListOrdered,Undo2,X} from "lucide-react";
import {useText} from "../../locale";
import "./studio.css";

export type TemplateFile={name:string;text:string};
type Props={library:TemplateFile[];update:(files:TemplateFile[])=>void;summary:string;count:number;occurrences:number;finding?:string;initial:string;close:()=>void;apply:(text:string)=>void};

// Expand only named fields, once. Evidence text can itself contain token-like content.
function render(body:string,fields:Map<string,string>){
  let valid=!!body.trim()&&!/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/.test(body);
  if(!valid||new TextEncoder().encode(body).length>65536)return null;
  let expanded=0;
  const value=body.replace(/\{\{([^{}]*)\}\}|\{\{|\}\}/g,(_,key:string)=>{
    if(!fields.has(key))valid=false;
    const field=fields.get(key)??"";
    expanded+=field.length;
    if(expanded>50000){valid=false;return "";}
    return field;
  });
  return valid?value:null;
}

export function Studio({library,update,summary,count,occurrences,finding,initial,close,apply}:Props){
  const t=useText(),dialog=useRef<HTMLDialogElement>(null),paper=useRef<HTMLTextAreaElement>(null);
  const action=finding!==undefined,limit=action?4000:50000;
  const fields=new Map([["count",String(count)],["occurrences",String(occurrences)],...(action?[["finding",finding] as const]:[["summary",summary] as const])]);
  const options=action?[
    [t("Remediation"),t("Finding: {{finding}}\nRecommended action:\nVerification:")],
    [t("Follow-up"),t("{{finding}}\nOwner:\nDue date:\nEvidence of closure:")]
  ]:[
    [t("Executive brief"),t("Unique findings: {{count}} · Occurrences: {{occurrences}}\n{{summary}}\n\nPriorities:")],
    [t("Scope and limitations"),t("Scope:\n{{summary}}\n\nCoverage limits:\nNext steps:")]
  ];
  const [draft,setDraft]=useState(initial),[body,setBody]=useState(options[0][1]);
  const [base,setBase]=useState(body),[preset,select]=useState("0");
  const [loading,load]=useState(false),[failure,fail]=useState(false);
  const preview=render(body,fields);
  const changed=body!==base;
  const discard=()=>!changed||window.confirm(t("Discard template edits?"));
  function cancel(){
    if((draft===initial&&!changed)||window.confirm(t("Discard unsaved changes?")))close();
  }
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    const editor=paper.current!;
    editor.focus();
    editor.setSelectionRange(editor.value.length,editor.value.length);
    return ()=>el.close();
  },[]);
  function choose(key:string,value:string){
    select(key);setBody(value);setBase(value);fail(false);
  }
  // Validate the entire set before replacing a usable library. Never persist
  // files in browser storage or send them with the report payload.
  async function attach(files:File[]){
    if(!discard())return;
    load(true);
    try{
      if(files.length>12||files.some(f=>!/[.]txt$/i.test(f.name)||f.size>65536)||
        new Set(files.map(f=>f.name.normalize().toLowerCase())).size!==files.length)throw Error();
      const templates=await Promise.all(files.map(async file=>{
        const text=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
        if(render(text,fields)===null)throw Error();
        return {name:file.name,text:text.replace(/\r\n?/g,"\n")};
      }));
      update(templates);
      choose("file-0",templates[0].text);
    }catch{fail(true);}
    finally{load(false);}
  }
  function insert(mode:"template"|"bullet"|"number"){
    const el=paper.current!,start=el.selectionStart,end=el.selectionEnd;
    const value=mode==="template"?preview:draft.slice(start,end).split("\n")
      .map((line,i)=>(mode==="bullet"?"• ":String(i+1)+". ")+line).join("\n");
    if(!value)return;
    const next=draft.slice(0,start)+value+draft.slice(end);
    if(next.length>limit){setOverflow(true);return;}
    setOverflow(false);setDraft(next);
    el.focus();
    requestAnimationFrame(()=>el.setSelectionRange(start+value.length,start+value.length));
  }
  const [overflow,setOverflow]=useState(false);
  const [search,find]=useState(""),[replacement,replace]=useState("");
  const matches=search?draft.split(search).length-1:0;
  function replaceMatches(){
    // Check the resulting size before allocating a potentially large replacement.
    if(!matches||draft.length+matches*(replacement.length-search.length)>limit){
      setOverflow(true);return;
    }
    setDraft(draft.split(search).join(replacement));
    setOverflow(false);
  }
  return <dialog className="rvStudio" data-studio ref={dialog} aria-labelledby="studio-title"
    onCancel={e=>{e.preventDefault();cancel();}}>
    <div className="studioTitle"><h2 id="studio-title">{action?t("Manual recommendation"):t("Executive summary")}</h2>
      <span className="studioCount"><bdi>{draft.length.toLocaleString(document.documentElement.lang)}</bdi> {t("characters")}</span>
      <button onClick={cancel} aria-label={t("Close")}><X/></button></div>
    <div className="studioBody">
      <section>
        <div className="studioRow">
          <button onClick={()=>insert("bullet")}><List/>{t("Bullets")}</button>
          <button onClick={()=>insert("number")}><ListOrdered/>{t("Numbered list")}</button>
          <button disabled={draft===initial} onClick={()=>{setDraft(initial);setOverflow(false);}}><Undo2/>{t("Reset text")}</button>
        </div>
        <div className="studioSearch">
          <input type="search" dir="auto" aria-label={t("Find text")} placeholder={t("Find text")} value={search} maxLength={256} onChange={e=>find(e.target.value)}/>
          <input type="search" dir="auto" aria-label={t("Replace with")} placeholder={t("Replace with")} value={replacement} maxLength={1024} onChange={e=>replace(e.target.value)}/>
          <button data-replace disabled={!matches} onClick={replaceMatches}>{t("Replace all")} · {matches}</button>
        </div>
        <textarea data-paper ref={paper} dir="auto" aria-label={t("Draft text")} value={draft} maxLength={limit}
          onChange={e=>{setDraft(e.target.value);setOverflow(false);}}/>
        <small>{draft.trim().split(/\s+/).filter(Boolean).length} {t("words")} · <bdi>{draft.length} / {limit}</bdi></small>
        {overflow&&<p role="alert">{t("Not enough space for this insertion.")}</p>}
      </section>
      <aside>
        <label>{t("Reusable template")}
          <select data-library disabled={loading} value={preset} onChange={e=>{
            const key=e.target.value;
            if(discard())choose(key,key.startsWith("file-")?library[Number(key.slice(5))].text:options[Number(key)]?.[1]??"");
          }}>
            {options.map(([label],i)=><option key={i} value={i}>{label}</option>)}
            <option value="empty">{t("Blank template")}</option>
            {library.length>0&&<optgroup label={t("Attached templates")}>{library.map((entry,i)=><option key={entry.name} value={"file-"+i}>{entry.name}</option>)}</optgroup>}
          </select>
        </label>
        <div className="studioRow">
          <input hidden multiple type="file" accept=".txt" data-attach disabled={loading} onChange={e=>{
            const files=Array.from(e.target.files??[]);e.target.value="";if(files.length)void attach(files);
          }}/>
          <button disabled={loading} onClick={()=>dialog.current?.querySelector<HTMLInputElement>("[data-attach]")?.click()}><FileUp/>{library.length?t("Replace files"):t("Attach TXT")}</button>
          {!!library.length&&<button disabled={loading} onClick={()=>{if(discard()){update([]);choose("0",options[0][1]);}}}>{t("Clear files")}</button>}
          {preview!==null&&!failure&&!loading&&<a data-export-template onClick={()=>setBase(body)} download={preset.startsWith("file-")?library[Number(preset.slice(5))].name:action?"recommendation.txt":"summary.txt"}
            href={"data:text/plain;charset=utf-8,"+encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(body)))}>{t("Download template")}</a>}
        </div>
        <small>{t("Up to 12 TXT files · UTF-8 · 64 KiB each. Only in this editor. Omit client details.")}</small>
        <textarea rows={4} dir="auto" data-pattern disabled={loading} aria-label={t("Template text")} value={body}
          onChange={e=>{setBody(e.target.value);fail(false);}}/>
        <div className="studioRow">{[...fields.keys()].map(key=><button key={key} title={key==="count"?t("Unique findings"):key==="occurrences"?t("Occurrences"):key==="summary"?t("Accepted analyst summary"):t("Accepted finding")} disabled={loading}
          onClick={()=>{setBody(body+"{{"+key+"}}");fail(false);}}><bdi dir="ltr">{"{{"+key+"}}"}</bdi></button>)}</div>
        <strong>{t("Insertion preview")}</strong>
        {failure||preview===null?<p role="alert">{t("Check file type, size, distinct names and permitted fields.")}</p>:
          <p data-template-preview dir="auto">{preview}</p>}
        <button data-insert disabled={loading||failure||!preview?.trim()} onClick={()=>insert("template")}>
          <ArrowDownToLine/>{t("Insert at cursor or replace selection")}</button>
      </aside>
    </div>
    <footer><small>{t("Apply to return to autosave. Download the template separately to reuse it.")}</small>
      <button data-apply-studio className="rvPrimary" disabled={loading||!draft.trim()||draft===initial}
        onClick={()=>{if(discard())apply(draft);}}><Check/>{t("Apply text")}</button></footer>
  </dialog>;
}
