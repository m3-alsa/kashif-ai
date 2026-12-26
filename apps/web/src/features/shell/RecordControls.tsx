import "./admin.css";
import {translate,useText} from "../../locale";
import type {ReactNode} from "react";
import type {LucideIcon} from "lucide-react";

/** Shared record-list chrome. The caller supplies counts and actions from its own data source. */
export function RecordHeading({title,count,children}:{title:string;count?:number;children:ReactNode}){
  return <div className="heading">
    <div className="title"><h1 tabIndex={-1}>{title}</h1>
      {count!==undefined&&<span className="total">{count}</span>}</div>
    {children}
  </div>;
}

export function Metric({icon:Icon,label,value,tone,selected,title,onClick,children,level}:{
  icon:LucideIcon;label:string;value:ReactNode;tone:string;level?:string;selected?:boolean;title?:string;
  onClick:()=>void;children?:ReactNode;
}){
  return <button type="button" data-level={level} className={"stat "+tone} aria-pressed={selected} title={title} onClick={onClick}>
    <span><Icon/>{label}</span><strong>{value}</strong>{children}
  </button>;
}

// These are finding states, distinct from the Open action and the inbox timestamp.
export function findingState(value:string,t:(key:string)=>string){
  if(t===translate){
    if(value==="Open")return t("open");
    if(value==="Resolved")return t("Finding resolved");
  }
  return t(value);
}

export function State({value,label}:{value:string;label?:string}){
  const t=useText();
  return <span className={"state "+value.split(" ")[0]}><i/>{label??t(value)}</span>;
}
