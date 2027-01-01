import {InventoryColumns} from "./InventoryColumns";
import {ResultMapping} from "./ResultMapping";
import {useText} from "../../locale";
import {readSettings,SampleLink} from "./Kit";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useBlocker} from "react-router";
import {CheckCircle2,FileSearch,Save,Upload,X} from "lucide-react";
import type {Outcome,ReaderExtension,ExtensionCatalog} from "../../../../../docs/api/contracts";
import {api,explain,Fault} from "../access/api";
import {packages,label,compatible,sources,isMapped,type Profile,type Reader,type ProfileInput,type Source} from "./library";

export type DialogAction="registerNative"|"register"|"toggle"|"published"|"retired"|"revoked";
type WriteProps={period:string;saved:(id:string)=>void};
type Write={action:string;path:string;method:"PUT"|"POST";version?:number;body:object};

/** An uncertain write is resolved by its original receipt, never retried as a second mutation. */
export function useSave({period,saved}:WriteProps) {
  const t=useText();
  const [busy,wait]=useState(false),[error,fail]=useState<string|{field:string}>("");
  const [pending,remember]=useState<{key:string;action:string}>();
  async function check(receipt:{key:string;action:string}) {
    wait(true);
    try {
      const result=await api<Outcome>("requests/"+receipt.key+"?action="+receipt.action,{period});
      if(result.state==="committed"&&result.result_ref)saved(result.result_ref);
      else if(result.state==="rejected"){remember(undefined);fail("Request rejected. Review your changes.");}
      else fail("Pending. Check again shortly.");
    }catch{fail("Outcome unknown. Check again before submitting another request.");}
    finally{wait(false);}
  }
  async function submit({action,path,method,body,version}:Write) {
    if(busy||pending)return;
    const key=crypto.randomUUID();
    wait(true);fail("");
    try{
      const result=await api<{id:string}>(path,{period,key,method,version,body});
      saved(result.id);
    }catch(e){
      if(!(e instanceof Fault)||["unavailable","pending","internal_error"].includes(e.problem.code)){
        remember({key,action});await check({key,action});
      }else{
        const field=e.problem.issues[0]?.path;
        fail(e.problem.code==="invalid_transition"?"This action is no longer available. Reload the revision.":
          field==="/code"?"Choose a unique code using letters, numbers, dots, underscores or hyphens.":
          field?{field:label(field.slice(1))}:explain(e));
      }
    }finally{wait(false);}
  }
  const notice=<>{error&&<p role="alert">{typeof error==="string"?t(error):<>{t("Check")} <bdi>{t(error.field)}</bdi> {t("against the local contract.")}</>}</p>}{pending&&
    <button type="button" disabled={busy} onClick={()=>check(pending)}>{t("Check outcome")}</button>}</>;
  return {submit,busy,disabled:busy||!!pending,notice};
}

export function Sample({source,value}:{source:Source;value:ProfileInput|Profile}) {
  const t=useText();
  const option=(name:string)=>value.defaults.find(pair=>pair.key===name)?.value;
  if(isMapped(source))return <section className="samplePreview">
    <h3><FileSearch/>{t("Field mapping")} · <bdi>{option("tool")}</bdi></h3>
    <dl>{value.defaults.filter(item=>!["tool","index_rejected"].includes(item.key)).map(item=>
      <div key={item.key}><dt>{t(label(item.key))}</dt><dd><bdi>{item.value}</bdi></dd></div>)}</dl>
    <small>{t("Example only · No file was processed")}</small>
  </section>;
  if(source==="csv")return <section className="samplePreview k-terminal">
    <h3><FileSearch/> {t("Synthetic preview")}</h3>
    <code className="k-terminal__highlight" dir="ltr">{[option("address_column")??"address",option("status_column")??"status"].join(option("delimiter")===";"?";":",")}</code>
    <p>{option("address_column")!==undefined?t("One IP per row. Status must be up, down or unknown. Unmapped columns are ignored."):
      t("One IP per row. Status must be up, down or unknown. Only these two columns are accepted.")}</p>
  </section>;
  const xml=source==="nmap";
  const sample=xml?'<host><status state="up"/></host>':'{"template-id":"sample-02"}';
  const skip=xml?option("missing_fields")==="flag":option("invalid_lines")==="partial_review";
  return <section className="samplePreview k-terminal">
    <h3><FileSearch/> {t("Synthetic preview")}</h3>
    <p>{t("Example only · No file was processed")}</p>
    <code className="k-terminal__highlight" dir="ltr">{sample}</code>
    <dl><dt>{t("Present")}</dt><dd>{xml?"host.status":"template-id"}</dd>
      <dt>{t("Missing")}</dt><dd>{xml?"host.address":"matched-at"}</dd>
      <dt>{t("Location")}</dt><dd>{xml?t("Host 2"):t("Line 2")}</dd>
      <dt>{t("Policy")}</dt><dd>{skip?t(xml?"Flag incomplete record":"Index and review valid lines"):t("Reject file")}</dd>
    </dl>
  </section>;
}

export function Editor(props:WriteProps & {source:Source;reader:Reader;original?:Profile;focusImport?:boolean;cancel:()=>void}) {
  const t=useText();
  const {source,reader,original}=props;
  const editing=original?.state==="draft";
  const pkg=packages[source];
  const [value,set]=useState<ProfileInput>(()=>original?{...pkg,defaults:original.defaults,
    allowed_changes:original.allowed_changes,input_spec:{...pkg.input_spec,max_bytes:original.input_spec.max_bytes}}:pkg);
  const [dirty,mark]=useState(false);
  const {submit,disabled,busy,notice}=useSave(props);
  const blocker=useBlocker(dirty||disabled);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(blocker.state==="blocked")dialog.current?.showModal();
    else dialog.current?.close();
  },[blocker.state]);
  useEffect(()=>{
    if(!dirty&&!disabled)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,disabled]);
  const [loadedFile,setLoadedFile]=useState("");
  const [importNote,report]=useState("");
  const [reading,read]=useState(false);
  const [extensions,register]=useState<ReaderExtension[]>();
  useEffect(()=>{
    if(source!=="mapped_installed")return;
    let stale=false;
    void api<ExtensionCatalog>("reader-extensions").then(result=>{
      if(!stale)register(result.entries??[]);
    }).catch(()=>{if(!stale)register([]);});
    return ()=>{stale=true;};
  },[source]);
  const installed=(profile:ProfileInput)=>extensions?.find(item=>
    item.id===profile.defaults.find(pair=>pair.key==="adapter")?.value&&
    item.digest===profile.defaults.find(pair=>pair.key==="stamp")?.value);
  const extension=installed(value);
  const pairExample=extension&&extension.prefix+Object.entries({address:"host.test",identifier:"F01",name:"Review",severity:"high"})
    .map(([key,example])=>(value.defaults.find(pair=>pair.key===key)?.value??key)+extension.assignment+example)
    .join(extension.separator);
  const ok=!reading&&compatible(source,value)&&(source!=="mapped_installed"||!!extension);
  async function importSettings(file:File){
    read(true);
    try{
      if(!file.name.toLowerCase().endsWith(".json")||!file.size||file.size>65536){
        report("Choose a non-empty .json file up to 64 KiB. No settings changed.");return;
      }
      const loaded=readSettings(source,await file.text());
      if(source==="mapped_installed"&&!installed(loaded))throw Error("Unknown extension");
      set(loaded);
      setLoadedFile(file.name);mark(true);report("Settings loaded. Check the draft before saving.");
    }catch{report("mismatch");}
    finally{read(false);}
  }
  function save(e:FormEvent){
    e.preventDefault();
    if(!ok)return;
    void submit({action:editing?"editProfile":"createProfile",method:editing?"PUT":"POST",
      path:editing?"profiles/"+original.id:"readers/"+reader.id+"/versions",
      version:editing?original.version:reader.version,body:value});
  }
  return <form className="readerEditor box" data-profile-editor onChange={e=>{
    if(!(e.target as HTMLElement).matches('input[type="file"],[data-csv-example]'))mark(true);
  }} onSubmit={save}>
    <div className="rLine"><h2><bdi>{reader.name}</bdi> · {editing?t("Edit draft ")+original.revision:original?t("Derive from revision ")+original.revision:t("New reading profile")}</h2>
      <button type="button" disabled={disabled} onClick={props.cancel}>{t("Cancel")}</button></div>
    <div className="kitImport">
      <div><strong>{t("Import settings ·")} {source}{t(".json · up to 64 KiB")}</strong>
        <small>{t("Optional. Use this reader’s Kashif template or edit the defaults below. Import replaces the form values only.")}</small></div>
      <label className="kitPicker"><Upload/>{t("Load profile settings")} <input dir="ltr" autoFocus={props.focusImport} type="file" accept=".json" disabled={disabled||reading}
        onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void importSettings(file);}}/></label>
      <SampleLink source={source} profile/>
      {loadedFile&&<small className="kitLoaded"><CheckCircle2/>{t("Last imported file")} · <bdi data-loaded-file>{loadedFile}</bdi></small>}
      {(reading||importNote)&&<small role="status" className={!reading&&!importNote.startsWith("Settings loaded")?"kitRejected":""}>
        {reading?t("Checking settings…"):importNote==="mismatch"?<>
          {t("This file does not match the ")}{sources[source].name}{t(" reading profile. Download ")}{source}{t(".json below and keep its structure. No settings changed.")}
        </>:t(importNote)}</small>}
    </div>
    <section className="readerInfo">
      <div><small>{t("File format")}</small><strong>{sources[source].format}</strong></div>
      <div><small>{t("Contract")}</small><strong>v{value.contract_version}</strong></div>
      <div><small>{t("Local package")}</small><strong>{value.reader_release}</strong></div>
    </section>
    <label>{t("Maximum file size in bytes · Up to")} {pkg.input_spec.max_bytes/1048576} MiB
      <input type="number" disabled={reading} lang="en" min={1} max={pkg.input_spec.max_bytes} required value={value.input_spec.max_bytes||""}
        onChange={e=>set({...value,input_spec:{...value.input_spec,max_bytes:Number(e.target.value)}})}/>
    </label>
    {source==="csv"&&<InventoryColumns value={value} set={set} disabled={reading||disabled}/>}
    {source==="mapped_installed"&&<fieldset className="inventoryColumns" disabled={reading||disabled}>
      <legend>{t("Installed extensions")}</legend>
      <label>{t("Adapter")}
        <select data-adapter value={extension?.id??""} required onChange={e=>{
          const next=extensions?.find(item=>item.id===e.target.value);
          if(next)set({...value,defaults:value.defaults.map(o=>o.key==="adapter"?{...o,value:next.id}:
            o.key==="stamp"?{...o,value:next.digest}:o)});
        }}>
          <option value="" disabled>{t("Choose a trusted extension")}</option>
          {extensions?.map(item=><option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
        </select>
      </label>
      {extension?<><small>{t("Output contract")} · <bdi>{extension.output}</bdi></small>
        <code dir="ltr">{pairExample}</code>
        <small>{t("Stamp")}</small><code dir="ltr" data-stamp>{extension.digest}</code></>:
        extensions?<p role="alert">{t("Extension unavailable or fingerprint changed.")}</p>:<small>{t("Loading reading profiles…")}</small>}
    </fieldset>}
    {isMapped(source)&&<ResultMapping source={source} value={value} set={set} disabled={reading||disabled}/>}
    <p>{t("Primary attachment · Required fields:")} {value.input_spec.required_fields.map(key=>
      value.defaults.find(pair=>pair.key===key+"_column")?.value??key).join(", ")}</p>
    <h3>{t("Reading options")}</h3>
    {value.input_spec.options.map(rule=><div className="optionRow" key={rule.key}>
      <label>{t(label(rule.key))}
        <select name="setting" value={value.defaults.find(v=>v.key===rule.key)?.value} disabled={reading||!rule.editable}
          onChange={e=>set({...value,defaults:value.defaults.map(pair=>pair.key===rule.key?{...pair,value:e.target.value}:pair)})}>
          {(rule.kind==="boolean"?["true","false"]:rule.choices).map(v=><option value={v} key={v}>{t(label(v))}</option>)}
        </select>
      </label>
      {rule.editable?<label className="activeField"><input type="checkbox" name="editable" disabled={reading}
        checked={value.allowed_changes.includes(rule.key)} onChange={e=>set({...value,allowed_changes:e.target.checked?
          [...value.allowed_changes,rule.key]:value.allowed_changes.filter(k=>k!==rule.key)})}/>{t("Allow analyst changes")}</label>:<span>{t("Required by contract")}</span>}
    </div>)}
    <Sample source={source} value={value}/>
    {notice}
    <div className="rLine rSave"><span className={ok?"rGood":""}>{ok?<><CheckCircle2/> {t("Compatible settings")}</>:t("Review file size and required options")}</span>
      <button type="submit" className="primary" data-save-profile disabled={disabled||!ok}><Save/>{t("Save draft")}</button></div>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();blocker.reset?.();}}>
      <h2>{t("Discard unsaved changes?")}</h2>
      <div className="rLine"><button type="button" data-keep onClick={()=>blocker.reset?.()}>{t("Keep editing")}</button>
        <button type="button" className="danger" disabled={busy} onClick={()=>blocker.proceed?.()}>{t("Discard")}</button></div>
    </dialog>
  </form>;
}

export function Confirm(props:WriteProps & {source:Source;reader?:Reader;row?:Profile;action:DialogAction;close:()=>void}){
  const t=useText();
  const {source,reader,row,action,close}=props;
  const modal=useRef<HTMLDialogElement>(null);
  const {submit,busy,disabled,notice}=useSave(props);
  useEffect(()=>{modal.current?.showModal();},[]);
  const registering=action==="register"||action==="registerNative";
  const title={registerNative:"Register and publish defaults",register:"Register reader",toggle:reader?.active?"Disable reader":"Enable reader",
    published:"Publish revision",retired:"Retire revision",revoked:"Revoke trust"}[action];
  function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    if(registering)void submit({path:"readers",action:"createReader",method:"POST",body:{...fields,source}});
    else if(action==="toggle"&&reader)void submit({path:"readers/"+reader.id,action:"toggleReader",method:"PUT",
      version:reader.version,body:{...fields,active:!reader.active}});
    else if(row)void submit({path:"profiles/"+row.id+"/transition",action:"profileTransition",method:"POST",
      version:row.version,body:{...fields,state:action}});
  }
  return <dialog ref={modal} aria-label={t(title)} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <div className="heading"><h2>{t(title)}</h2><button disabled={busy} aria-label={t("Close")} onClick={close}><X/></button></div>
    <form onSubmit={save}>
      {registering?<>
        <label>{t("Reader name")}<input name="name" defaultValue={sources[source].name+" "+sources[source].format} required maxLength={160}/></label>
        <label>{t("Unique code")}<input name="code" defaultValue={source+"-"+packages[source].format} required maxLength={64}/></label>
        {action==="registerNative"&&<>
          <p>{t(source==="nmap"?"Include hosts and services. Flag incomplete records for review.":
            "Retain supported metadata. Reject the reading if a record is invalid.")}</p>
          <label>{t("Decision reason")}<textarea name="publish_reason" required maxLength={4000}/></label>
        </>}
      </>:<>
        <p>{reader?.name}{action!=="toggle"&&t(" · Revision ")+row?.revision}</p>
        <p>{t({toggle:reader?.active?"Stop new selections without changing published settings.":"Make published settings available for selection.",
          published:"Seal this revision and retire the previous publication. Existing references stay pinned.",
          retired:"Remove this revision from new selections. Existing references stay pinned.",
          revoked:"Withdraw trust permanently. This revision cannot be restored."}[action])}</p>
        <label>{t("Decision reason")}<textarea name="reason" required maxLength={4000}/></label>
      </>}
      {notice}
      <button type="submit" disabled={disabled} className={action==="revoked"?"danger":"primary"}>{t(title)}</button>
    </form>
  </dialog>;
}
