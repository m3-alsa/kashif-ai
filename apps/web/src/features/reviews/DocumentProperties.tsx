import {useEffect,useRef,useState} from "react";
import {AlignCenter,AlignLeft,AlignRight,Bold,Italic,List,ListOrdered,Underline} from "lucide-react";
import type {ReportSection,SnapshotView} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {formatSection,imageData,labels,rebase,type Format} from "./documentModel";

type Props={section:ReportSection;summary:string;meta:SnapshotView;update:(part:ReportSection,summary?:string)=>void};
export function DocumentProperties({section:s,summary,meta,update}:Props){
  const t=useText();
  const [imageError,fail]=useState(false),[loading,wait]=useState(false);
  const [term,find]=useState(""),[change,replace]=useState("");
  const box=useRef<HTMLTextAreaElement>(null);
  const accept=useRef(update);
  accept.current=update;
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const text=s.kind==="summary"?summary:s.text??"",limit=s.kind==="summary"?50000:16000;
  const matches=term?text.split(term).length-1:0;
  const overflow=text.length+matches*(change.length-term.length)>limit;
  function write(value:string){
    const marks=rebase(s.marks,text,value);
    update({...s,marks,...(s.kind==="text"?{text:value}:{})},s.kind==="summary"?value:undefined);
  }
  function format(flag:Format){
    const field=box.current!;
    const {selectionStart:start,selectionEnd:end}=field;
    update(formatSection(s,flag,start,end));
    field.focus();field.setSelectionRange(start,end);
  }
  const rows=s.rows??[],width=rows[0]?.length??0;
  const rtl=document.documentElement.dir==="rtl";
  return <>
    {s.kind!=="page_break"&&<label>{t("Section title")}
      <input maxLength={160} value={s.title??""} placeholder={t(labels[s.kind])} disabled={loading}
        onChange={e=>update({...s,title:e.target.value})}/>
    </label>}
    {(s.kind==="text"||s.kind==="summary")&&<>
      <div className="docTools" role="group" aria-label={t("Text formatting")}>
        {([["bold",Bold,"Bold"],["italic",Italic,"Italic"],["underline",Underline,"Underline"]] as const).map(([flag,Icon,name])=>
          <button key={flag} data-format={flag} onClick={()=>format(flag)} aria-label={t(name)} title={t(name)} aria-pressed={!!s[flag]}><Icon/></button>)}
        {([["bullet",List,"Bulleted list"],["ordered",ListOrdered,"Numbered list"]] as const).map(([list,Icon,name])=>
          <button key={list} onClick={()=>update({...s,list:s.list===list?"none":list})} aria-label={t(name)} title={t(name)}
            aria-pressed={s.list===list}><Icon/></button>)}
        {([["start",rtl?AlignRight:AlignLeft,"Align start"],["center",AlignCenter,"Align center"],["end",rtl?AlignLeft:AlignRight,"Align end"]] as const)
          .map(([align,Icon,name])=><button key={align} onClick={()=>update({...s,align})} aria-label={t(name)} title={t(name)}
            aria-pressed={(s.align??"start")===align}><Icon/></button>)}
      </div>
      <textarea data-block-text="" dir="auto" rows={8} ref={box} value={text} maxLength={limit}
        placeholder={t("Write your assessment")} aria-label={t("Section text")} onChange={e=>write(e.target.value)}/>
      <small>{text.length} / {limit}</small>
      <label>{t("Find in section")} · {matches}
        <input data-search-document="" value={term} maxLength={200} onChange={e=>find(e.target.value)}/>
      </label>
      <label>{t("Replace with")}
        <input data-replace-document="" value={change} maxLength={1000} onChange={e=>replace(e.target.value)}/>
      </label>
      <button data-replace-section="" disabled={!matches||overflow} onClick={()=>write(text.split(term).join(change))}>{t("Replace all")}</button>
    </>}
    {s.kind==="table"&&<>
      <div className="docCells"><table><tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>
        <input data-table-cell="" maxLength={500} aria-label={t("Cell")+" "+(i+1)+" / "+(j+1)} value={cell}
          onChange={e=>update({...s,rows:rows.map((line,k)=>k===i?line.map((old,l)=>l===j?e.target.value:old):line)})}/>
      </td>)}</tr>)}</tbody></table></div>
      <div className="docTools">
        <button data-add-row="" disabled={rows.length>=50} onClick={()=>update({...s,rows:[...rows,Array(width).fill("")]})}>{t("Add row")}</button>
        <button disabled={width>=10} onClick={()=>update({...s,rows:rows.map(row=>[...row,""])})}>{t("Add column")}</button>
        <button disabled={rows.length===1} onClick={()=>update({...s,rows:rows.slice(0,-1)})}>{t("Remove last row")}</button>
        <button disabled={width===1} onClick={()=>update({...s,rows:rows.map(row=>row.slice(0,-1))})}>{t("Remove last column")}</button>
      </div>
    </>}
    {s.kind==="image"&&<>
      <label>{t("Choose an image")}
        <input type="file" accept="image/png,image/jpeg" data-image="" disabled={loading} onChange={async e=>{
          const file=e.target.files?.[0];e.target.value="";
          if(!file)return;
          wait(true);fail(false);
          try{const image=await imageData(file);if(mounted.current)accept.current({...s,image});}
          catch{fail(true);}finally{wait(false);}
        }}/>
      </label>
      <small>{t("PNG or JPEG · up to 32 KiB and 2048 pixels per side")}</small>
      {imageError&&<small role="alert">{t("Image rejected. Check its format and size.")}</small>}
      <label>{t("Source receipt")}
        <select value={s.receipt_id??""} disabled={loading} onChange={e=>update({...s,receipt_id:e.target.value||undefined})}>
          <option value="">{t("No linked receipt")}</option>
          {meta.overview.receipts.map(r=><option key={r.id} value={r.id}>#{r.number} · {r.original_name}</option>)}
        </select>
      </label>
    </>}
  </>;
}
