import {createContext,useContext,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {Link} from "react-router";
import {Building2,ChevronRight} from "lucide-react";
import type {Engagement} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import "./live-workspace.css";

export function ClientCard({to,client,label}:{to:string;client:string;label:string}){
  return <Link className="client" to={to} title={client+" · "+label}>
    <Building2/><span><bdi>{client}</bdi><small>{label}</small></span><ChevronRight/>
  </Link>;
}

// The authorized page owns the content. The shell retains only the DOM target.
export const WorkspaceSlot=createContext<HTMLElement|null>(null);
export function WorkspacePanel({job,children,to}:{job:Engagement;children?:ReactNode;to?:string}){
  const slot=useContext(WorkspaceSlot);
  const t=useText();
  if(!slot)return null;
  const overview="/engagements?"+new URLSearchParams({case:job.id,period:job.period_id});
  return createPortal(<div data-live-workspace="">
    <ClientCard to={to??overview} client={job.client_name} label={job.reference+" · "+job.name}/>
    {children&&<><h3>{t("Quick views")}</h3>{children}</>}
  </div>,slot);
}
