import {useText} from "../../locale";
import {useState,type ReactNode} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import "./paging.css";

export const pageSizes=[10,20,25,50,100,250] as const;
export const defaultSize=20;
export function rowLimit(value:string|null){
  return pageSizes.find(n=>String(n)===value)??defaultSize;
}

/** Page numbers are one-based. A selected record takes precedence over a stale page hint. */
export function pageWindow(total:number,size:number,requested:number,index=-1){
  const last=Math.max(1,Math.ceil(total/size));
  const wanted=Number.isSafeInteger(requested)&&requested>0?requested:1;
  const page=index>=0&&index<total?Math.floor(index/size)+1:Math.min(wanted,last);
  const start=(page-1)*size;
  return {page,last,start,end:Math.min(start+size,total),resize:(next:number)=>
    Math.floor((index>=0&&index<total?index:start)/next)+1};
}

export function RowLimit({size,onChange,initial=defaultSize}:{size:number;onChange:(size:number)=>void;initial?:number}){
  const t=useText();
  const choices=Array.from(new Set([initial,...pageSizes])).sort((a,b)=>a-b);
  return <label className="rowLimit">{t("Rows per page")}
    <select data-page-size="" value={size} onChange={e=>onChange(choices.find(n=>String(n)===e.target.value)??initial)}>
      {choices.map(n=><option key={n} value={n}>{n}</option>)}
    </select>
  </label>;
}

type WindowProps<T>={rows:T[];selected?:string;initial?:number;children:(rows:T[],start:number)=>ReactNode};

/** Keep a stable identity on resize and live insertions. A deliberate page turn can leave the detail open. */
export function Paged<T>({rows,selected,initial=defaultSize,children}:WindowProps<T>){
  const t=useText();
  const id=(item:T)=>item&&typeof item==="object"&&"id" in item?String(item.id):undefined;
  const [state,set]=useState({size:initial,page:1,selected,anchor:selected});
  const {size}=state;
  const anchor=selected===state.selected?state.anchor:selected;
  const index=anchor?rows.findIndex(item=>id(item)===anchor):-1;
  const {start,end,page,last}=pageWindow(rows.length,size,anchor&&index<0?1:state.page,index);
  function move(page:number,next=size){
    set({page,size:next,selected,anchor:id(rows[(page-1)*next])});
  }
  return <>
    {rows.length>10&&<div className="tableWindow">
      <RowLimit initial={initial} size={size} onChange={next=>{
        const picked=selected?rows.findIndex(item=>id(item)===selected):-1;
        move(1+Math.floor((picked>=start&&picked<end?picked:start)/next),next);
      }}/>
      <small aria-live="polite"><bdi>{start+1}–{end}</bdi> {t("of")} {rows.length}</small>
      {last>1&&<div>
        <button type="button" disabled={page===1} aria-label={t("Previous page")} onClick={()=>move(page-1)}><ChevronLeft/></button>
        <button type="button" disabled={page===last} aria-label={t("Next page")} onClick={()=>move(page+1)}><ChevronRight/></button>
      </div>}
    </div>}
    {children(rows.slice(start,end),start)}
  </>;
}
