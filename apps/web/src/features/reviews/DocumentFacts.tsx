import {memo,useState} from "react";
import {LockKeyhole} from "lucide-react";
import {useText} from "../../locale";
import type {FrozenItem,ReportSection} from "../../../../../docs/api/contracts";
import type {Source} from "./DocumentPaper";
import {fieldLabel,valueLabel} from "./findingLabels";

export const dynamic=["inventory","findings","risks","chart","recommendations","evidence"] as const;
const levels=["critical","high","medium","low","info","unknown"];
const badges=["#b52348","#cc532b","#a47810","#137d63","#326dad","#626d84"];
const value=(row:FrozenItem,key:string)=>row.values.find(v=>v.key===key)?.value;
const code=(i:number)=>"F-"+String(i+1).padStart(3,"0");

function Chart({selected}:{selected:FrozenItem[]}){
  const t=useText();
  const counts=levels.map(()=>0);
  for(const row of selected){
    const key=(value(row,"severity")??"unknown").toLowerCase();
    counts[levels.includes(key)?levels.indexOf(key):levels.length-1]++;
  }
  const peak=Math.max(1,...counts);
  return <div data-chart="" className="docChart">
    {levels.map((level,i)=><div key={level} data-chart-level={level} data-count={counts[i]}>
      <span>{t(level)}</span><span className="docTrack"><i style={{background:badges[i],width:counts[i]*100/peak+"%"}}/></span>
      <bdi>{counts[i]}</bdi>
    </div>)}
    <small>{t("Accepted occurrences")} · {selected.length}</small>
  </div>;
}

// The document stores selection IDs only. No current findings or live inventory reads here.
export const DocumentFacts=memo(function DocumentFacts({part,source}:{part:ReportSection;source:Source}){
  const t=useText();
  const {items,meta,notes,editor}=source;
  const selection=part.item_ids?new Set(part.item_ids):null;
  const selected=items.map((row,i)=>({row,id:code(i)})).filter(({row})=>!selection||selection.has(row.item_id));
  const assetIds=new Set(selected.map(({row})=>value(row,"asset_id")).filter(Boolean));
  const inventory=editor.inventory?.filter(a=>!selection||!!a.id&&assetIds.has(a.id));
  const receipts=new Map(meta.overview.receipts.map(r=>[r.id,r]));
  const labels=part.kind==="risks"?["severity","priority","criticality","verdict"]:["severity","verdict"];
  return <div className="docReadOnly">
    <small><LockKeyhole/>{t("Accepted snapshot")} · <bdi>{meta.submission.snapshot_id.slice(0,8)}</bdi></small>
    {part.kind==="inventory"?<>
      {!selection&&<div>{t("Assets")} {meta.overview.assets} · {t("Services")} {meta.overview.services}</div>}
      {inventory?.map((asset,i)=><div key={i} data-asset-ref={asset.id}>
        <bdi>{asset.name}</bdi> · <bdi>{asset.services.join(", ")||t("Not established")}</bdi>
      </div>)}
      {selection&&!inventory?.length&&<p>{t("No frozen asset labels for this selection.")}</p>}
    </>:part.kind==="chart"?<Chart selected={selected.map(s=>s.row)}/>:selected.map(({row,id})=>
      <div key={row.item_id} data-row-ref={row.item_id}>
        <bdi>{id}</bdi> · <bdi>{row.title}</bdi>
        {part.kind==="recommendations"?<div className="docNote" dir="auto">{notes[row.item_id]||"—"}</div>:
          part.kind==="evidence"?row.evidence.map((entry,i)=>{
            const receipt=receipts.get(entry.receipt_id);
            return <div key={i} data-cited={entry.observation_id}>
              <bdi>{receipt?"EV-"+String(receipt.number).padStart(3,"0")+" · "+receipt.original_name:entry.receipt_id}</bdi> ·{" "}
              <bdi>{entry.field}</bdi> · <bdi>{entry.locator}</bdi>
            </div>;
          }):<div>{row.values.filter(v=>labels.includes(v.key)).map(v=>fieldLabel(v.key,t)+" · "+valueLabel(v,t)).join(" / ")}</div>}
      </div>)}
  </div>;
});

type Props={section:ReportSection;source:Source;update:(section:ReportSection)=>void};
export function FactSelection({section,source,update}:Props){
  const t=useText();
  const [term,search]=useState(""),[limit,more]=useState(25);
  const current=new Set(section.item_ids??source.items.map(row=>row.item_id));
  const rows=source.items.map((row,i)=>({row,id:code(i)})).filter(({row,id})=>
    (row.title+" "+id).toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()));
  function change(id:string,enabled:boolean){
    const selected=new Set(current);
    if(enabled)selected.add(id);else selected.delete(id);
    const ids=source.items.filter(i=>selected.has(i.item_id)).map(i=>i.item_id);
    if(ids.length>0&&(ids.length<=500||ids.length===source.items.length))
      update({...section,item_ids:ids.length===source.items.length?undefined:ids});
  }
  return <>
    <small className="docLock"><LockKeyhole/>{t("Read-only facts from the accepted snapshot. Request a correction to change the source.")}</small>
    <small>{t("Included in this section")} · {current.size} / {source.items.length}</small>
    <button disabled={!section.item_ids} onClick={()=>update({...section,item_ids:undefined})}>{t("Include all")}</button>
    <input type="search" aria-label={t("Find an accepted item")} placeholder={t("Find an accepted item")} value={term}
      onChange={e=>{search(e.target.value);more(25);}}/>
    {rows.slice(0,limit).map(({row,id})=><div className="docRecord" key={row.item_id}>
      <label className="docCheck"><input type="checkbox" data-item-choice={row.item_id} checked={current.has(row.item_id)}
        disabled={current.has(row.item_id)?current.size===1||current.size>501:current.size>=500}
        onChange={e=>change(row.item_id,e.target.checked)}/><span><bdi>{id}</bdi> · <bdi>{row.title}</bdi></span></label>
      <button data-item-only="" onClick={()=>update({...section,item_ids:[row.item_id]})}>{t("Only this item")}</button>
      <details><summary>{t("Source locations")} · {row.evidence.length}</summary>
        <bdi>{row.item_id}</bdi>
        {row.evidence.map((entry,i)=><div key={i} data-source-id={entry.observation_id}>
          <bdi>{entry.field} · {entry.locator}</bdi>
          <small>{t("Receipt")} · <bdi>{entry.receipt_id}</bdi></small>
          <small>{t("Observation")} · <bdi>{entry.observation_id}</bdi></small>
        </div>)}
      </details>
    </div>)}
    {rows.length>limit&&<button onClick={()=>more(limit+25)}>{t("Show more")}</button>}
  </>;
}
