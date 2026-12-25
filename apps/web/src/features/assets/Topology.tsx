import {useText} from "../../locale";
import {useLayoutEffect,useRef} from "react";
import {Focus,Minus,Plus,Server} from "lucide-react";
import type {Asset,Relation} from "../../../../../docs/api/contracts";

type Props={assets:Asset[];edges:Relation[];selected?:string;zoom:number;
  select:(id:string)=>void;scale:(n:number)=>void};

/** Layout controls placement only. Never derive a link from adjacent nodes. */
export function Topology({assets,edges,selected,zoom,select,scale}:Props){
  const t=useText();
  const viewport=useRef<HTMLDivElement>(null);
  const columns=Math.max(1,Math.ceil(Math.sqrt(assets.length)));
  const lines=Math.ceil(assets.length/columns);
  const dense=lines>4||columns>5;
  const scaleFactor=zoom/100;
  const width=Math.max(450,columns*214), height=Math.max(296,Math.ceil(assets.length/columns)*138);
  const points=new Map(assets.map((a,i)=>[a.id,{
    x:(i%columns+.5)*width/columns,y:(Math.floor(i/columns)+.5)*height/Math.ceil(assets.length/columns)
  }]));
  useLayoutEffect(()=>{
    const box=viewport.current;
    const node=box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(!box||!node)return;
    box.scrollLeft=node.offsetLeft-box.clientWidth/2;
    box.scrollTop=node.offsetTop-box.clientHeight/2;
  },[selected,zoom]);
  return <>
    <div className="atMapTools">
      <span className="atLegend">{t("Observed")}</span><span className="atLegend dotted">{t("Inferred")}</span>
      <button aria-label={t("Zoom out")} disabled={zoom<=50} onClick={()=>scale(zoom-25)}><Minus/></button>
      <b data-zoom={zoom}>{zoom}%</b>
      <button aria-label={t("Zoom in")} data-zoom-in disabled={zoom>=200} onClick={()=>scale(zoom+25)}><Plus/></button>
      <button data-fit onClick={()=>scale(100)}><Focus/>{dense?t("Reset"):t("Fit")}</button>
    </div>
    <div className="atViewport" dir="ltr" ref={viewport} tabIndex={0} aria-label={t("Scrollable asset map")}>
      <div className="atCanvas" style={{width:zoom+"%",height:zoom+"%",
        minHeight:dense?lines*90*scaleFactor:undefined,minWidth:dense?columns*145*scaleFactor:undefined}}>
        <svg className="atEdges" aria-hidden="true" viewBox={"0 0 "+width+" "+height} preserveAspectRatio="none">
          <defs><marker id="atArrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
            <path d="M0 0L6 3L0 6Z" fill="#537995"/></marker></defs>
          {edges.map(edge=>{
            const a=points.get(edge.from_asset_id),b=points.get(edge.to_asset_id);
            if(!a||!b)return null;
            return <polyline key={edge.id} data-edge={edge.state} fill="none" strokeWidth="2"
              points={a.x+","+a.y+" "+(a.x+b.x)/2+","+(a.y+b.y)/2+" "+b.x+","+b.y}
              stroke={edge.state==="observed"?"#097c80":"#906223"}
              strokeDasharray={edge.state==="inferred"?"6 5":undefined} markerMid="url(#atArrow)"/>;
          })}
        </svg>
        {assets.map(asset=>{
          const point=points.get(asset.id)!;
          return <button key={asset.id} data-asset-node={asset.id} className="atNode"
            aria-pressed={asset.id===selected} onClick={()=>select(asset.id)} title={asset.display_name}
            style={{left:100*point.x/width+"%",top:100*point.y/height+"%",width:"min(150px,"+87/columns+"%)",
              padding:zoom<100?"3px":undefined}}>
            {zoom>=100&&<Server/>}<span>{asset.display_name}</span>
          </button>;
        })}
      </div>
    </div>
    {!edges.length&&<p className="atNote">{t("No supported links between these assets. Placement does not imply connectivity.")}</p>}
  </>;
}
