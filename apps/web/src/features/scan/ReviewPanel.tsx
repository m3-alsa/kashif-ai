import {useState} from "react";
import {Link} from "react-router";
import {FileSignature,SlidersHorizontal,BookOpen} from "lucide-react";
import type {Engagement,Finding,Report} from "../../../../../docs/api/contracts";
import {formatCount,useText} from "../../locale";
import {Paged} from "../tables/Paging";
import {levels} from "../findings/data";

const parts=["Executive summary","Risk distribution","Finding details"];
type Props={item:Engagement;rows:Finding[];reports?:Report[]};

export function ReviewPanel({item,rows,reports}:Props){
  const t=useText();
  const [query,search]=useState(""),[severity,filter]=useState("");
  const [title,rename]=useState(item.name),[sections,toggle]=useState(parts);
  const matches=rows.filter(row=>(!severity||row.severity===severity)&&
    [row.title,row.asset_name,row.source,row.id].some(value=>value?.toLowerCase().includes(query.trim().toLowerCase())));
  const count=(level:string)=>rows.filter(row=>row.severity===level).length;
  const url=new URLSearchParams({case:item.id,period:item.period_id});
  const confirmed=rows.filter(row=>row.verdict==="confirmed").length;
  if(reports)return <div className="scanGrid" data-report-sheet="">
    <section className="box">
      <h2><SlidersHorizontal/>{t("Report settings")}</h2>
      <label>{t("Report title")}<input maxLength={140} value={title} onChange={e=>rename(e.target.value)}/></label>
      {parts.map(part=><label key={part} className="scanCheck"><input type="checkbox"
        checked={sections.includes(part)} onChange={e=>toggle(e.target.checked?[...sections,part]:sections.filter(p=>p!==part))}/>{t(part)}</label>)}
      <p className="scanNote">{t("Local preview only. Nothing is saved or sent.")}</p>
      <h3>{t("Reports")}</h3>
      {reports.length?reports.map(report=><bdi key={report.id}>{report.reference}</bdi>):<small>{t("No reports yet.")}</small>}
      <Link className="button" to={"/reports?"+url}><FileSignature/>{t("Open report editor")} · Word / PDF</Link>
    </section>
    <article className="scanPaper">
      <div className="scanLine"><strong>KASHIF AI / {item.reference}</strong><small>{t("Preview only")}</small></div>
      <h2 dir="auto">{title||item.name}</h2>
      {sections.includes(parts[0])&&<><h3>{t(parts[0])}</h3>
        <p>{t("Findings")} · {formatCount(rows.length)}　{t("confirmed")} · {formatCount(confirmed)}</p>
        <p>{t("Based on current findings. Issued reports use approved snapshots.")}</p></>}
      {sections.includes(parts[1])&&<><h3>{t(parts[1])}</h3>
        {levels.map(level=><div key={level} className="scanBar"><span>{t(level)}</span>
          <meter min={0} max={rows.length||1} value={count(level)} aria-label={t(level)}/>{formatCount(count(level))}</div>)}</>}
      {sections.includes(parts[2])&&<><h3>{t(parts[2])}</h3>
        {rows.slice(0,5).map(row=><p key={row.id}>{row.title} · {t(row.severity)} · {t(row.verdict.replace("_"," "))}</p>)}
        {rows.length>5&&<small>{t("Showing the first five findings.")}</small>}</>}
    </article>
  </div>;
  return <>
    <div className="scanMetrics">{[["Findings",rows.length],["critical",count("critical")],["high",count("high")],["confirmed",confirmed]].map(([key,value])=>
      <div key={key} data-grade={key}>{t(String(key))}<strong>{formatCount(Number(value))}</strong></div>)}</div>
    <section className="box">
      <h2><BookOpen/>{t("Review and classify findings")}</h2>
      <div className="scanFields"><label>{t("Search")}<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
        <label>{t("Severity")}<select value={severity} onChange={e=>filter(e.target.value)}>
          <option value="">{t("All severities")}</option>
          {levels.map(level=><option key={level} value={level}>{t(level)}</option>)}</select></label></div>
      <Paged key={severity+":"+query} rows={matches}>{page=><div className="scanOverflow">
        <table data-review-table=""><thead><tr>{["ID","Finding","Asset","Severity","Verdict","Source"].map(key=><th key={key}>{t(key)}</th>)}</tr></thead>
        <tbody>{page.map(row=><tr key={row.id}>
          <td><bdi title={row.id}>{row.id.slice(0,8)}</bdi></td>
          <td><Link to={"/findings?"+url+"&finding="+encodeURIComponent(row.id)}>{row.title}</Link></td>
          <td><bdi>{row.asset_name||"—"}</bdi></td>
          <td><span className="scanBadge" data-grade={row.severity}>{t(row.severity)}</span></td>
          <td>{t(row.verdict.replace("_"," "))}</td><td><bdi>{row.source||"—"}</bdi><small> · {t("Imported file")}</small></td>
        </tr>)}
        {!page.length&&<tr><td colSpan={6}>{t("No matching findings.")}</td></tr>}</tbody></table>
      </div>}</Paged>
    </section>
  </>;
}
