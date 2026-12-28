import type {ReactNode} from "react";
import {LockKeyhole} from "lucide-react";
import {useText} from "../../locale";
import type {ReportSection,SnapshotView,FrozenItem} from "../../../../../docs/api/contracts";
import {labels,type Draft} from "./documentModel";

export type Source={meta:SnapshotView;items:FrozenItem[];notes:Record<string,string>;reference:string};

function RichText({part,text}:{part:ReportSection;text:string}){
  let cursor=0;
  function line(value:string){
    const first=cursor,last=first+value.length;
    cursor=last+1;
    const marks=(part.marks??[]).filter(m=>m.start<last&&m.end>first);
    const edges=[...new Set([first,last,...marks.flatMap(m=>[Math.max(first,m.start),Math.min(last,m.end)])])].sort((a,b)=>a-b);
    return edges.slice(1).map((end,i)=>{
      const start=edges[i],style=marks.find(m=>m.start<=start&&m.end>=end);
      let content:ReactNode=text.slice(start,end);
      if(style?.bold??part.bold)content=<strong>{content}</strong>;
      if(style?.italic??part.italic)content=<em>{content}</em>;
      if(style?.underline??part.underline)content=<u>{content}</u>;
      return <span key={i}>{content}</span>;
    });
  }
  const List=part.list==="ordered"?"ol":"ul";
  return <div className="docRich" data-rendered="" style={{textAlign:part.align??"start"}} dir="auto">
    {part.list&&part.list!=="none"?<List>{text.split("\n").map((v,i)=><li key={i}>{line(v)}</li>)}</List>:line(text)}
  </div>;
}

function Body({part,draft,source,outline}:{part:ReportSection;draft:Draft;source:Source;outline:Map<string,number>}){
  const t=useText();
  const {meta,items,reference,notes}=source;
  if(part.kind==="text"||part.kind==="summary")return <RichText part={part} text={part.kind==="summary"?draft.summary:part.text??""}/>;
  if(part.kind==="image")return <figure>
    {part.image&&/^data:image\/(png|jpeg);base64,/.test(part.image)?<img src={part.image} alt={part.title||t("Evidence image")}/>:t("Choose an image")}
    {part.receipt_id&&<figcaption>{meta.overview.receipts.find(r=>r.id===part.receipt_id)?.original_name}</figcaption>}
  </figure>;
  if(part.kind==="table")return <table><tbody>{part.rows?.map((row,i)=><tr key={i}>{row.map((value,j)=>
    <td key={j} dir="auto">{value||" "}</td>)}</tr>)}</tbody></table>;
  const style=draft.document.style??{};
  if(part.kind==="cover")return <div className="docLead" data-cover="">
    <div className="docBrands">{([["logo","Organization logo"],["client_logo","Client logo"]] as const).map(([key,title])=>
      style[key]&&/^data:image\/(png|jpeg);base64,/.test(style[key])&&<img key={key} src={style[key]} alt={t(title)}/>)}</div>
    <strong>{style.company}</strong>
    <bdi>{reference}</bdi>
    <span>{t("Accepted")} #{meta.submission.number}</span>
  </div>;
  if(part.kind==="contents")return <div data-contents="">
    {draft.document.sections.filter(s=>!["contents","cover","page_break"].includes(s.kind)).map(s=>
      <div key={s.id}><span>{s.title||t(labels[s.kind])}</span>{style.page_numbers!==false&&<bdi>{outline.get(s.id)}</bdi>}</div>)}
  </div>;
  if(part.kind==="page_break")return null;
  if(part.kind==="inventory")return <div>{t("Assets")} {meta.overview.assets} · {t("Services")} {meta.overview.services}</div>;
  const chosen=items.filter(i=>!part.item_ids||part.item_ids.includes(i.item_id));
  return <div className="docReadOnly">
    <small><LockKeyhole/>{t("Accepted snapshot")} · <bdi>{draft.document.snapshot_id.slice(0,8)}</bdi></small>
    {chosen.map(item=><div key={item.item_id}>
      <bdi>{item.title}</bdi>
      {part.kind==="recommendations"&&<div dir="auto">{notes[item.item_id]}</div>}
      {part.kind==="evidence"&&<div>{item.evidence.map((e,i)=><bdi key={i}>{e.field} · {e.locator} </bdi>)}</div>}
    </div>)}
  </div>;
}

type Props={draft:Draft;source:Source;active?:string;choose?:(id:string)=>void};
export function DocumentPaper({draft,source,active,choose}:Props){
  const t=useText();
  const style=draft.document.style??{},fontSize=style.size??11,margin=style.margin_mm??20;
  const pages:ReportSection[][]=[[]],outline=new Map<string,number>();
  let isolated=false;
  for(const part of draft.document.sections){
    const own=part.kind==="cover"||part.kind==="contents";
    if((own||isolated||part.kind==="page_break")&&pages.at(-1)!.some(s=>s.kind!=="page_break"))pages.push([]);
    isolated=own;
    pages[pages.length-1].push(part);
    outline.set(part.id,pages.length);
  }
  return <div className="documentCanvas" data-canvas="">
    {pages.map((parts,index)=><article key={index} data-a4="" className="documentPage"
      style={{fontFamily:style.font||"Arial",fontSize:"clamp(11px,"+fontSize/5.95+"cqw,"+fontSize+"pt)",
        padding:"min("+margin+"mm,"+margin/2.1+"cqw)"}}>
      {style.watermark&&<div className="docWatermark" aria-hidden="true">{style.watermark}</div>}
      <div className="docMast"><bdi>{style.header||source.reference}</bdi><span>{t("Draft")}</span></div>
      {parts.map(s=><section key={s.id} data-document-id={s.id} data-block-kind={s.kind} data-active={active===s.id}
        onClick={()=>choose?.(s.id)} onKeyDown={e=>{if(choose&&["Enter"," "].includes(e.key)){e.preventDefault();choose(s.id);}}}
        role={choose?"button":undefined} tabIndex={choose?0:undefined}>
        <h3>{s.title||t(labels[s.kind])}</h3>
        <Body part={s} draft={draft} source={source} outline={outline}/>
      </section>)}
      <div className="docFoot"><span>{style.footer}</span>
        {style.page_numbers!==false&&<bdi data-page-number="" dir="ltr">{index+1} / {pages.length}</bdi>}</div>
    </article>)}
  </div>;
}
