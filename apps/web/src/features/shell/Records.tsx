import {useText} from "../../locale";
import { Link, useLocation, useParams } from "react-router";
import { ArrowLeft, ArrowUpRight, ChevronRight, FileText, Files, Globe, Server, ShieldCheck } from "lucide-react";
import { base, list, findings, assets, type Finding } from "./sample";
import { Notes } from "./Notes";

export function Badge({ item }: {item: Finding}) {
  const t=useText();
  return <span className={"severity " + item.severity}><i className="bars" aria-hidden="true"><i/><i/><i/><i/></i>{t(item.severity)}</span>;
}

import {findingState,State} from "./RecordControls";
export {State};

export function Missing(){
  const t=useText();
  return <main><div className="box"><h1 tabIndex={-1}>{t("Record unavailable")}</h1>
    <p>{t("This link does not match a record in the sample engagement.")}</p>
    <Link to={list}>{t("Return to findings")}</Link></div></main>;
}

export function Detail(){
  const t=useText();
  const params = useParams();
  const location = useLocation();
  const item = findings.find(f => f.id === params.findingId || f.evidence === params.evidenceId);
  if (!item) return <Missing/>;
  const evidence = Boolean(params.evidenceId);
  const findingUrl = list + "/" + item.id;
  const returnTo = location.state?.from;
  const from = typeof returnTo === "string" && returnTo.startsWith(list + "?") ? returnTo : list;
  return <main>
    <Link className="back" to={evidence ? findingUrl : from} state={{from}}><ArrowLeft/>
      {evidence ? item.id + " · "+t("Finding details") : t("Back to findings")}</Link>
    <div className="heading"><div><small className="eyebrow">{evidence ? item.evidence : item.id}</small>
      <h1 tabIndex={-1}>{evidence ? t("Evidence record") : t(item.title)}</h1></div>
      <Link className="button" to={location.pathname} target="_blank" rel="noopener"><ArrowUpRight/> {t("Open in new tab")}</Link>
    </div>
    <div className="record-grid">
      <section className="box">
        <h2>{evidence ? <><FileText/> {item.file}</> : <><ShieldCheck/> {t("Finding details")}</>}</h2>
        <div className="actions"><Badge item={item}/><State value={item.status} label={findingState(item.status,t)}/></div>
        <dl>
          <dt>{t("Asset")}</dt><dd><bdi>{item.asset.host}</bdi></dd>
          <dt>{t("Address")}</dt><dd><bdi>{item.asset.ip}</bdi></dd>
          <dt>{t("Source")}</dt><dd>{item.source}</dd>
          <dt>{t("Observed")}</dt><dd>{item.seen.replace("Dec ",t("Dec")+" ")}{t(", 2026 UTC")}</dd>
        </dl>
        {evidence ? <div data-evidence className="excerpt k-terminal">
          <small>{t("Saved excerpt · Line")} {item.line}</small>
          <strong className="k-terminal__highlight"><bdi>{t(item.title)}</bdi></strong>
          <bdi dir="auto">{item.note}</bdi>
        </div> : <Link className="attachment" id="open-record" to={base + "/evidence/" + item.evidence}
          state={{from}}><FileText/><span><strong>{item.evidence} {t("· View evidence")}</strong>
          <small>{item.file} {t("· Line")} {item.line}</small></span><ChevronRight/></Link>}
      </section>
      {evidence ? <Notes key={item.evidence} id={item.evidence}/> :
        <section className="box"><h2><Files/> {t("Traceability")}</h2>
          <p>{t("This sample finding links to one record from a saved")} {item.source} {t("file.")}</p>
          <p className="muted">{t("Its severity describes the sample record. Use the linked evidence to review the source and add a note.")}</p>
        </section>}
    </div>
  </main>;
}

export function Directory({ mode }: {mode: "assets" | "evidence" | "overview"}) {
  const t=useText();
  return <main><div className="heading"><h1 tabIndex={-1}>
    {t({assets:"Assets", evidence:"Evidence", overview:"Engagement overview"}[mode])}</h1></div>
    {mode === "overview" ? <section className="box">
      <h2><Globe/>{t("Cedar Trading")}</h2>
      <p>{t("Infrastructure assessment · Dec 10 – 22, 2026 · Sample engagement")}</p>
      <div className="tiles">{[["Findings", findings.length, list], ["Assets", assets.length, base+"/assets"],
        ["Evidence", findings.length, base+"/evidence"]].map(([name, count, href]) =>
          <Link key={name} to={String(href)} className="attachment"><span>{t(String(name))}<strong>{count}</strong></span><ChevronRight/></Link>)}</div>
    </section> : <div className="tiles">{mode === "assets" ? assets.map((asset, i) =>
      <Link id={"asset-"+i} key={asset.host} className="attachment" to={list + "?asset=" + i}>
        <Server/><span><strong>{asset.host}</strong><small>{asset.ip} · {findings.filter(f=>f.asset===asset).length} {t("findings")}</small></span><ChevronRight/>
      </Link>) : findings.map(f =>
      <Link id={f.evidence} className="attachment" key={f.id} to={base + "/evidence/" + f.evidence}>
        <FileText/><span><strong>{f.evidence} · {f.file}</strong><small>{t(f.title)}</small></span><ChevronRight/>
      </Link>)}</div>}
  </main>;
}
