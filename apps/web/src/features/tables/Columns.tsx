import {ArrowDown,ArrowUp,GripVertical,Pin,RotateCcw,X} from "lucide-react";
import {useRef} from "react";
import {useText} from "../../locale";
import "./columns.css";

export type Layout<K extends string>={
  order:K[];hidden:K[];widths:Partial<Record<K,number>>;
  sticky?:K;spacing:"compact"|"normal"|"spacious";
};
export const defaults=<K extends string>(order:K[]):Layout<K>=>({order,hidden:[],widths:{},spacing:"normal"});
export function visibleColumns<K extends string>({order,hidden,sticky}:Layout<K>){
  const shown=order.filter(key=>!hidden.includes(key));
  return sticky&&shown.includes(sticky)?[sticky,...shown.filter(k=>k!==sticky)]:shown;
}

type Props<K extends string>={
  layout:Layout<K>;columns:K[];locked:K;titles:Record<K,string>;widths:Record<K,number>;
  change:(layout:Layout<K>)=>void;close:()=>void;
};

export function Columns<K extends string>({layout,columns,locked,titles,widths,change,close}:Props<K>){
  const t=useText(),dragging=useRef<K|null>(null);
  const {order,hidden,sticky,spacing}=layout;
  function move(key:K,index:number){
    if(index<0||index>=order.length)return;
    const next=order.filter(k=>k!==key);
    next.splice(index,0,key);
    change({...layout,order:next});
  }
  return <section data-layout="" className="columnMenu" aria-label={t("Columns")}>
    <div className="columnsBar">
      <label>{t("Row spacing")}
        <select data-spacing="" value={spacing} onChange={e=>change({...layout,spacing:e.target.value as typeof spacing})}>
          <option value="compact">{t("Compact")}</option>
          <option value="normal">{t("Normal")}</option>
          <option value="spacious">{t("Spacious")}</option>
        </select>
      </label>
      <button type="button" data-layout-reset="" onClick={()=>change(defaults(columns))}><RotateCcw/>{t("Reset")}</button>
      <button type="button" aria-label={t("Close")} onClick={close}><X/></button>
    </div>
    <small>{t("Drag a column or use the arrows. The pinned column appears first.")}</small>
    {order.map((key,i)=>{
      const name=t(titles[key]),shown=!hidden.includes(key);
      const width=layout.widths[key]??widths[key];
      return <div key={key} data-layout-column={key} draggable
        onDragStart={e=>{dragging.current=key;e.dataTransfer.setData("text/plain",key);}}
        onDragEnd={()=>dragging.current=null}
        onDragOver={e=>{if(dragging.current)e.preventDefault();}}
        onDrop={e=>{e.preventDefault();if(dragging.current)move(dragging.current,i);dragging.current=null;}}>
        <label><GripVertical/><input type="checkbox" checked={shown} disabled={key===locked}
          onChange={()=>change({...layout,hidden:shown?[...hidden,key]:hidden.filter(k=>k!==key),
            sticky:sticky===key?undefined:sticky})}/>{name}</label>
        <label className="columnRange">
          <input type="range" min="100" max="420" step="10" value={width} disabled={!shown}
            aria-label={t("Column width")+" · "+name} draggable onDragStart={e=>{e.preventDefault();e.stopPropagation();}}
            onChange={e=>change({...layout,widths:{...layout.widths,[key]:Number(e.target.value)}})}/>
          <output>{width}</output>
        </label>
        <button type="button" data-stick="" aria-label={t("Pin column")+" · "+name} aria-pressed={sticky===key}
          disabled={!shown} onClick={()=>change({...layout,sticky:sticky===key?undefined:key})}><Pin/></button>
        <button type="button" data-move="up" aria-label={t("Move up")+" · "+name} disabled={!i}
          onClick={()=>move(key,i-1)}><ArrowUp/></button>
        <button type="button" data-move="down" aria-label={t("Move down")+" · "+name} disabled={i===order.length-1}
          onClick={()=>move(key,i+1)}><ArrowDown/></button>
      </div>;
    })}
  </section>;
}
