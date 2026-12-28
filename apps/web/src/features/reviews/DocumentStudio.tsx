import {useEffect,useRef,useState} from "react";
import {ArrowDown,ArrowUp,Check,FileText,Image,PanelTop,Redo2,Table,Trash2,Undo2,X,Paintbrush,BookOpen,List} from "lucide-react";
import {useText} from "../../locale";
import type {ReportInput,ReportSection} from "../../../../../docs/api/contracts";
import {bytes,labels,rebaseSummary,type Draft,type Kind} from "./documentModel";
import {DocumentProperties} from "./DocumentProperties";
import {DocumentDesign} from "./DocumentDesign";
import {dynamic,FactSelection} from "./DocumentFacts";
import {ChartColumn,ClipboardList,Files,Monitor,ShieldAlert,SquareCheck} from "lucide-react";
import {DocumentPaper,type Source} from "./DocumentPaper";
import "./document.css";

type Props={initial:Draft;input:ReportInput;source:Source;path:string;period:string;apply:(value:Draft)=>void;close:()=>void};
type Frame={draft:Draft;active:string};

export function DocumentStudio({initial,input,source,path,period,apply,close}:Props){
  const t=useText(),dialog=useRef<HTMLDialogElement>(null);
  const [frame,set]=useState<Frame>(()=>({draft:initial,active:initial.document.sections.find(s=>s.kind==="summary")!.id}));
  const [past,history]=useState<Frame[]>([]),[future,forward]=useState<Frame[]>([]);
  const {active,draft}=frame,{sections}=draft.document;
  const index=sections.findIndex(s=>s.id===active),selected=sections[index];
  const [tab,open]=useState("paper");
  const [design,showDesign]=useState(false);
  const [failure,fail]=useState("");
  const changed=JSON.stringify(initial)!==JSON.stringify(draft);
  const trimmed=draft.summary.trim();
  const documentValue=rebaseSummary(draft.document,draft.summary,trimmed)!;
  const size=bytes({...input,document:documentValue,working_text:trimmed});
  const missing=sections.find(s=>s.kind==="image"&&!s.image);
  const disabled=!trimmed||size>65536||!!missing;
  useEffect(()=>{
    const node=dialog.current!;node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    const current=dialog.current?.querySelector('[data-active="true"]');
    current?.scrollIntoView({block:"start"});
  },[active,tab]);

  function cancel(){if(!changed||window.confirm(t("Discard unsaved changes?")))close();}
  function revise(next:ReportSection[],id=active,summary=draft.summary,doc=draft.document){
    if(next.some(s=>(s.marks?.length??0)>100)){fail("Too many style ranges. Split this section.");return;}
    history([...past.slice(-59),frame]);forward([]);fail("");
    set({active:id,draft:{summary,document:{...doc,sections:next}}});
  }
  function update(section:ReportSection,summary?:string){
    if(section.id!==active)return;
    revise(sections.map(s=>s.id===section.id?section:s),active,summary);
  }
  function move(delta:number){
    const next=sections.slice();
    next.splice(index,1);next.splice(index+delta,0,selected);revise(next);
  }
  function remove(){
    const next=sections.filter(s=>s.id!==active);
    revise(next,next[Math.min(index,next.length-1)].id);
  }
  function undo(){
    if(!past.length)return;
    set(past[past.length-1]);history(past.slice(0,-1));forward([...future,frame]);fail("");
  }
  function redo(){
    if(!future.length)return;
    set(future[future.length-1]);forward(future.slice(0,-1));history([...past,frame]);fail("");
  }
  function add(kind:Kind){
    const fresh:ReportSection={id:crypto.randomUUID(),kind,...(kind==="table"?{rows:[["",""],["",""]]}:{})};
    const next=sections.slice();
    const pos=kind==="cover"?0:kind==="contents"?Number(sections[0].kind==="cover"):index+1;
    next.splice(pos,0,fresh);revise(next,fresh.id);
    showDesign(false);
    open("properties");
  }
  function select(id:string){set({...frame,active:id});showDesign(false);open("properties");}
  const tools:Kind[]=["text","table","image","page_break","cover","contents"];
  const icons={chart:ChartColumn,inventory:Monitor,evidence:Files,findings:ClipboardList,risks:ShieldAlert,recommendations:SquareCheck};
  const message=failure||(size>65536?"Draft exceeds the 64 KiB save limit.":missing?"Choose an image or remove the empty section.":!trimmed?"Enter an executive summary.":"");
  return <dialog data-document="" ref={dialog} className="documentStudio" aria-labelledby="docTitle"
    onCancel={e=>{e.preventDefault();cancel();}} onKeyDown={e=>{
      if(!e.ctrlKey&&!e.metaKey)return;
      const key=e.key.toLowerCase();
      if(key==="z"||key==="y"){e.preventDefault();if(key==="y"||e.shiftKey)redo();else undo();}
    }}>
    <div className="docFrame" data-tab={tab}>
      <div className="docBar">
        <div><b id="docTitle">{t("Document editor")}</b><small><bdi>{source.reference}</bdi></small></div>
        <button onClick={undo} data-undo="" title={t("Undo")} aria-label={t("Undo")} disabled={!past.length}><Undo2/></button>
        <button onClick={redo} data-redo="" title={t("Redo")} aria-label={t("Redo")} disabled={!future.length}><Redo2/></button>
        <button data-design-settings="" aria-label={t("Page design")} title={t("Page design")} aria-pressed={design}
          onClick={()=>{showDesign(!design);open("properties");}}><Paintbrush/></button>
        <button className="docAccept" data-apply-document="" disabled={disabled} onClick={()=>apply({summary:trimmed,document:documentValue})}>
          <Check/>{t("Apply draft")}</button>
        <button onClick={cancel} aria-label={t("Close")}><X/></button>
      </div>
      <div className="docTabs">
        {[["library","Sections"],["paper","Page"],["properties","Properties"]].map(([id,label])=>
          <button key={id} data-doc-tab={id} aria-pressed={tab===id} onClick={()=>open(id)}>{t(label)}</button>)}
      </div>
      <div className="docPanes">
        <aside className="docLibrary">
          <h3>{t("Insert section")}</h3>
          <div className="docAdd">{tools.map(kind=>{
            const Icon=kind==="text"?FileText:kind==="page_break"?PanelTop:kind==="table"?Table:kind==="cover"?BookOpen:kind==="contents"?List:Image;
            const unique=kind==="cover"||kind==="contents";
            return <button key={kind} disabled={sections.length>=64||(unique&&sections.some(p=>p.kind===kind))}
              data-add={kind} onClick={()=>add(kind)}><Icon/>{t(labels[kind])}</button>;
          })}</div>
          <details className="docInsert" open>
            <summary>{t("Snapshot sections")}</summary>
            <div className="docAdd">{dynamic.map(kind=>{
              const Icon=icons[kind];
              return <button key={kind} disabled={sections.length>=64} data-add={kind} onClick={()=>add(kind)}>
                <Icon/>{t(labels[kind])}</button>;
            })}</div>
          </details>
          <h3>{t("Sections")} · {sections.length} / 64</h3>
          {sections.map((s,i)=><button key={s.id} className="docIndex" data-part={s.kind} aria-pressed={active===s.id}
            onClick={()=>select(s.id)}><bdi>{i+1}</bdi><span>{s.title||t(labels[s.kind])}</span></button>)}
        </aside>
        <DocumentPaper draft={draft} source={source} active={active} choose={select}/>
        <aside className="docInspector">
          {design?<DocumentDesign path={path+"/templates"} period={period} doc={draft.document}
            change={doc=>revise(doc.sections,active,draft.summary,doc)}/>:<>
          <h3>{t(labels[selected.kind])}</h3>
          <div className="docTools">
            <button disabled={index===0} aria-label={t("Move up")} onClick={()=>move(-1)}><ArrowUp/></button>
            <button disabled={index===sections.length-1} aria-label={t("Move down")} onClick={()=>move(1)}><ArrowDown/></button>
            <button disabled={selected.kind==="summary"} aria-label={t("Remove section")} onClick={remove}><Trash2/></button>
          </div>
          <DocumentProperties key={active} section={selected} summary={draft.summary} update={update} meta={source.meta}/>
          {dynamic.some(k=>selected.kind===k)&&<FactSelection key={"items-"+active} section={selected} source={source} update={update}/>}
          </>}
        </aside>
      </div>
      <div className="docStatus"><span role="status">{message?t(message):t("Apply changes, then save or preview in the report editor.")}</span>
        <bdi>{Math.ceil(size/1024)} / 64 {t("KiB")}</bdi></div>
    </div>
  </dialog>;
}
