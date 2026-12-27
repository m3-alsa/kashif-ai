import type {ReactNode} from "react";
import {Activity,BookOpen,Boxes,BriefcaseBusiness,ClipboardList,CodeXml,Database,FileCheck2,FileSearch,
  FileText,FlaskConical,FolderOpen,HardDrive,History,Layers3,Network,Settings2,ShieldAlert,Users} from "lucide-react";

const icons={cases:BriefcaseBusiness,settings:Settings2,components:Boxes,knowledge:Database,dictionary:BookOpen,
  schema:CodeXml,readers:FileSearch,evidence:FolderOpen,assets:Network,operations:Activity,tasks:Layers3,training:FlaskConical,
  accounts:Users,audit:History,storage:HardDrive,followups:ClipboardList,reports:FileText,submissions:FileCheck2,findings:ShieldAlert};

export function SectionTitle({area,children}:{area:keyof typeof icons;children:ReactNode}){
  const Icon=icons[area];
  return <h1 className="sectionTitle" tabIndex={-1}><Icon aria-hidden="true"/><span>{children}</span></h1>;
}

export function RecordTitle({area,title,count,children}:{area:"findings"|"accounts"|"audit"|"storage";title:string;count?:number;children:ReactNode}){
  return <div className="heading">
    <div className="title"><SectionTitle area={area}>{title}</SectionTitle>
      {count!==undefined&&<span className="total">{count}</span>}</div>
    {children}
  </div>;
}
