import {useText} from "../../locale";
import {useLayoutEffect, useMemo, useRef, type MouseEvent} from "react";
import {Link, useLocation, useSearchParams} from "react-router";
import {ChevronLeft, ChevronRight} from "lucide-react";
import {destination, reset} from "./data";
import {RowLimit} from "../tables/Paging";
import {defaults} from "../tables/Columns";
import {columns} from "./order";

export type Position={finding?:string; source?:string; listTop:number; detailTop:number};
/** View preferences share the lifetime of this authorized desk, not the browser profile. */
export class Positions extends Map<string,Position>{
  pins=new Set<string>();
  layout=defaults(columns);
  clear(){
    super.clear();
    this.pins.clear();
    this.layout=defaults(columns);
  }
}

/** Keep offsets and anchor identities only for this tab and assignment, never evidence or drafts. */
export function usePosition(positions:Positions,ready:boolean,selected:string|null){
  const {key}=useLocation();
  const split=useRef<HTMLDivElement>(null);
  // A cancelled navigation may rerender the current draft. Only read on entry.
  const saved=useMemo(()=>positions.get(key),[key,positions]);
  function remember(event:MouseEvent<HTMLDivElement>){
    const anchor=(event.target as Element).closest<HTMLAnchorElement>("a[data-finding],a[data-source]");
    if(!anchor||event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    positions.delete(key);
    positions.set(key,{finding:anchor.dataset.finding,source:anchor.dataset.source,
      listTop:split.current?.querySelector(".frScroll")?.scrollTop??0,
      detailTop:split.current?.querySelector(".frDetail")?.scrollTop??0});
    if(positions.size>60)positions.delete(positions.keys().next().value!);
  }
  useLayoutEffect(()=>{
    const list=split.current?.querySelector<HTMLElement>(".frScroll");
    if(!ready||!list)return;
    if(saved){
      list.scrollTop=saved.listTop;
      const link=Array.from(list.querySelectorAll<HTMLAnchorElement>("a[data-finding]"))
        .find(a=>a.dataset.finding===saved.finding);
      link?.focus({preventScroll:true});
    }else if(selected)list.querySelector("[aria-selected=true]")?.scrollIntoView({block:"nearest"});
    else list.scrollTop=0;
  },[key,ready,selected,saved]);
  return {split,remember,saved};
}

/** Citations are loaded after the list. Restore only a field present in this verified response. */
export function useCitationPosition(saved:Position|undefined,ready:boolean){
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const panel=ref.current?.closest(".frDetail");
    if(!ready||!panel||!saved?.source)return;
    const link=Array.from(panel.querySelectorAll<HTMLAnchorElement>("a[data-source]"))
      .find(a=>a.dataset.source===saved.source);
    if(link){
      panel.scrollTop=saved.detailTop;
      link.focus({preventScroll:true});
    }
  },[saved,ready]);
  return ref;
}

export function Pager({page,total,pageSize,onSize}:{page:number;total:number;pageSize:number;onSize:(size:number)=>void}){
  const t=useText();
  const [query]=useSearchParams();
  const last=Math.ceil(total/pageSize);
  if(!total)return null;
  const first=Math.max(1,Math.min(page-2,last-4));
  const to=(n:number)=>destination(query,{...reset,page:String(n)});
  return <nav className="frPager" aria-label={t("Findings pages")}>
    <RowLimit size={pageSize} onChange={onSize}/>
    <span aria-live="polite"><bdi>{(page-1)*pageSize+1}–{Math.min(page*pageSize,total)}</bdi> {t("of")} {total}</span>
    {last>1&&<>
    {page>1?<Link aria-label={t("Previous findings page")} to={to(page-1)} preventScrollReset><ChevronLeft/></Link>:
      <button aria-label={t("Previous findings page")} disabled><ChevronLeft/></button>}
    {Array.from({length:Math.min(5,last)},(_,i)=>i+first).map(n=>
      <Link key={n} data-page={n} aria-current={n===page?"page":undefined}
        to={to(n)} preventScrollReset>{n}</Link>)}
    {page<last?<Link aria-label={t("Next findings page")} to={to(page+1)} preventScrollReset><ChevronRight/></Link>:
      <button aria-label={t("Next findings page")} disabled><ChevronRight/></button>}
    </>}
  </nav>;
}
