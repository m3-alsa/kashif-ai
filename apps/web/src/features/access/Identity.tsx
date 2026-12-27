import {FileCheck2, Globe2, Network, Server, ShieldCheck} from "lucide-react";
import {KashifLogo} from "../../Brand";
import {useText} from "../../locale";

// Decorative topology only. No nodes represent a customer asset or a service check.
export function Identity(){
  const t=useText();
  const nodes=[[90,115,Server],[409,81,Network],[427,287,Globe2],[129,324,FileCheck2]] as const;
  return <section className="identity">
    <KashifLogo collapsed={false} subtitle={t("Network Security Assessment")}/>
    <svg aria-hidden="true" className="topology" viewBox="0 0 520 420" fill="none">
      <defs>
        <linearGradient id="trace" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#67e8f9"/><stop offset="1" stopColor="#6366f1"/>
        </linearGradient>
        <radialGradient id="halo"><stop stopColor="#0891b2" stopOpacity=".48"/><stop offset="1" stopColor="#0e7490" stopOpacity="0"/></radialGradient>
      </defs>
      <circle cx="260" cy="210" r="205" fill="url(#halo)"/>
      {[75,108,150,192].map((r,i)=><circle key={r} r={r} cx="260" cy="210" stroke="#38bdf8" opacity=".3" strokeDasharray={i%2?"3 6":undefined}/>)}
      <g stroke="url(#trace)" strokeWidth="1.5">
        <path d="M90 115H165L260 210H350L427 287M129 324V274L193 210H260L389 81H409"/>
        <path d="M90 115V235L129 274M409 81V161L350 220V287H427" strokeDasharray="3 6"/>
        <path d="M260 144L317 177V243L260 276L203 243V177Z" fill="#0a1e37" strokeWidth="2"/>
      </g>
      <ShieldCheck x="228" y="178" color="#67e8f9" size={64} strokeWidth={1.4}/>
      {nodes.map(([x,y,Glyph])=><g key={x} transform={"translate("+x+" "+y+")"}>
        <rect x="-24" y="-24" width="48" height="48" rx="14" stroke="#3686af" fill="#0b1a32"/>
        <Glyph x="-11" y="-11" size={22} color="#7dd3fc"/>
      </g>)}
      {[[165,115],[350,210],[129,274],[409,161],[344,126],[185,60]].map(([x,y])=>
        <circle key={x} cx={x} cy={y} r="4" fill="#67e8f9" stroke="#22d3ee33" strokeWidth="10"/>)}
    </svg>
    <div className="identityCopy"><strong>{t("Network Security Assessment Platform")}</strong>
      <p>{t("Collect evidence, review findings and prepare reports in one workspace.")}</p></div>
  </section>;
}
