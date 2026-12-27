import {useText} from "../../locale";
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

export function RowLimit({size,onChange}:{size:number;onChange:(size:number)=>void}){
  const t=useText();
  return <label className="rowLimit">{t("Rows per page")}
    <select data-page-size="" value={size} onChange={e=>onChange(rowLimit(e.target.value))}>
      {pageSizes.map(n=><option key={n} value={n}>{n}</option>)}
    </select>
  </label>;
}
