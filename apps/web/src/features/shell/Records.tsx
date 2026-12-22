import { Link, useLocation, useParams } from "react-router";
import { ArrowLeft, ArrowUpRight, ChevronRight, FileText, Files, Globe, Server, ShieldCheck } from "lucide-react";
import { base, list, findings, assets, type Finding } from "./sample";
import { Notes } from "./Notes";

export function Badge({ item }: {item: Finding}) {
  return <span className={"severity " + item.severity}><i className="bars" aria-hidden="true"><i/><i/><i/><i/></i>{item.severity}</span>;
}

export function State({ value }: {value: string}) {
  return <span className={"state " + value.split(" ")[0]}><i/>{value}</span>;
}

export function Missing(){
  return <main><div className="box"><h1 tabIndex={-1}>Record unavailable</h1>
    <p>This link does not match a record in the sample engagement.</p>
    <Link to={list}>Return to findings</Link></div></main>;
}

export function Detail(){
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
      {evidence ? item.id + " · Finding details" : "Back to findings"}</Link>
    <div className="heading"><div><small className="eyebrow">{evidence ? item.evidence : item.id}</small>
      <h1 tabIndex={-1}>{evidence ? "Evidence record" : item.title}</h1></div>
      <Link className="button" to={location.pathname} target="_blank" rel="noopener"><ArrowUpRight/> Open in new tab</Link>
    </div>
    <div className="record-grid">
      <section className="box">
        <h2>{evidence ? <><FileText/> {item.file}</> : <><ShieldCheck/> Finding details</>}</h2>
        <div className="actions"><Badge item={item}/><State value={item.status}/></div>
        <dl>
          <dt>Asset</dt><dd><bdi>{item.asset.host}</bdi></dd>
          <dt>Address</dt><dd><bdi>{item.asset.ip}</bdi></dd>
          <dt>Source</dt><dd>{item.source}</dd>
          <dt>Observed</dt><dd>{item.seen}, 2026 UTC</dd>
        </dl>
        {evidence ? <div data-evidence className="excerpt">
          <small>Saved excerpt · Line {item.line}</small>
          <strong><bdi>{item.title}</bdi></strong>
          <bdi dir="auto">{item.note}</bdi>
        </div> : <Link className="attachment" id="open-record" to={base + "/evidence/" + item.evidence}
          state={{from}}><FileText/><span><strong>{item.evidence} · View evidence</strong>
          <small>{item.file} · Line {item.line}</small></span><ChevronRight/></Link>}
      </section>
      {evidence ? <Notes key={item.evidence} id={item.evidence}/> :
        <section className="box"><h2><Files/> Traceability</h2>
          <p>This sample finding links to one record from a saved {item.source} file.</p>
          <p className="muted">Its severity describes the sample record. Use the linked evidence to review the source and add a note.</p>
        </section>}
    </div>
  </main>;
}

export function Directory({ mode }: {mode: "assets" | "evidence" | "overview"}) {
  return <main><div className="heading"><h1 tabIndex={-1}>
    {{assets:"Assets", evidence:"Evidence", overview:"Engagement overview"}[mode]}</h1></div>
    {mode === "overview" ? <section className="box">
      <h2><Globe/>Cedar Trading</h2>
      <p>Infrastructure assessment · Dec 10 – 22, 2026 · Sample engagement</p>
      <div className="tiles">{[["Findings", findings.length, list], ["Assets", assets.length, base+"/assets"],
        ["Evidence", findings.length, base+"/evidence"]].map(([name, count, href]) =>
          <Link key={name} to={String(href)} className="attachment"><span>{name}<strong>{count}</strong></span><ChevronRight/></Link>)}</div>
    </section> : <div className="tiles">{mode === "assets" ? assets.map((asset, i) =>
      <Link id={"asset-"+i} key={asset.host} className="attachment" to={list + "?asset=" + i}>
        <Server/><span><strong>{asset.host}</strong><small>{asset.ip} · {findings.filter(f=>f.asset===asset).length} findings</small></span><ChevronRight/>
      </Link>) : findings.map(f =>
      <Link id={f.evidence} className="attachment" key={f.id} to={base + "/evidence/" + f.evidence}>
        <FileText/><span><strong>{f.evidence} · {f.file}</strong><small>{f.title}</small></span><ChevronRight/>
      </Link>)}</div>}
  </main>;
}
