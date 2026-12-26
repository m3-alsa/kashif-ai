import {useText} from "../../locale";
import {useEffect,useRef} from "react";
import {ArrowDown,ArrowUp,GripVertical,X} from "lucide-react";
import {defaults,labels,presets,width,type Layout} from "./data";

export function Columns({layout,set,close}:{layout:Layout;set:(v:Layout)=>void;close:()=>void}){
  const t=useText();
  const dialog=useRef<HTMLDialogElement>(null);
  const {columns,widths}=layout;
  useEffect(()=>{dialog.current?.showModal();},[]);
  function order(next:string[]){
    set({...layout,columns:next,widths:next.map(c=>widths[columns.indexOf(c)]??width(c))});
  }
  function move(c:string,i:number){
    if(c==="operation"||!columns.includes(c)||i<=0||i>=columns.length)return;
    const next=columns.filter(x=>x!==c);
    next.splice(i,0,c);
    order(next);
  }
  return <dialog className="wConfig" ref={dialog} onCancel={close} aria-label={t("Customize columns")}>
    <div className="wLine"><h2 className="wGrow">{t("Customize columns")}</h2><button onClick={close} aria-label={t("Close")}><X/></button></div>
    <p>{t("Drag to reorder or use the arrows. Operation stays fixed.")}</p>
    <div className="wLine">{Object.entries(presets).map(([name,cols])=>
      <button key={name} onClick={()=>order(cols)}>{t(name)}</button>)}</div>
    <div className="wChoices">
      {[...columns,...Object.keys(labels).filter(c=>!columns.includes(c))].map(c=>{
        const i=columns.indexOf(c);
        return <div className="wLine" key={c} draggable={i>0}
          onDragStart={e=>e.dataTransfer.setData("text/plain",c)}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData("text/plain"),i);}}>
          <label className="wGrow"><input type="checkbox" data-column={c} checked={i>=0} disabled={i===0}
            onChange={()=>order(i<0?[...columns,c]:columns.filter(x=>x!==c))}/>{t(labels[c])}</label>
          {i>=0&&<><input type="range" min={i===0?210:110} max="420" step="2" value={widths[i]}
            aria-label={t("Width of ")+t(labels[c])} onChange={e=>set({...layout,widths:widths.map((w,k)=>k===i?Number(e.target.value):w)})}/>
            <small>{widths[i]}{t("px")}</small>
            <button aria-label={t("Move up")+" "+c} disabled={i<=1} onClick={()=>move(c,i-1)}><ArrowUp/></button>
            <button aria-label={t("Move down")+" "+c} disabled={i===0||i===columns.length-1} onClick={()=>move(c,i+1)}><ArrowDown/></button>
            <GripVertical/></>}
        </div>;
      })}
    </div>
    <div className="wLine"><button onClick={()=>set({...layout,columns:defaults.columns,widths:defaults.widths})}>{t("Reset columns")}</button>
      <button className="primary" data-close-config onClick={close}>{t("Done")}</button></div>
  </dialog>;
}
