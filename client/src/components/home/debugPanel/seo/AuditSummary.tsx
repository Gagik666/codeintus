import { useMemo, useState } from "react";
import type { SeoSnapshot } from "../../../../redux/debugSlice/types";
import { audit } from "./audit";
import { statuses } from "./rules";
import styles from "../components/SeoInspector.module.css";
import type { Evidence } from "./verification";

export function Disclaimer() {
  return <aside className={styles.disclaimer}><strong>SEO Disclaimer</strong>
    <p>CodeIntus provides automated SEO analysis for informational and diagnostic purposes only. Results may be incomplete, inaccurate, or affected by changes in search engine guidelines. Passing all checks does not guarantee crawling, indexing, search rankings, or rich results in Google, Bing, Yandex, or other search engines.</p>
    <p>Always verify important findings using official search engine documentation and webmaster tools.</p></aside>;
}

export function AuditSummary({snapshot}:{snapshot:SeoSnapshot}) {
  const [evidence,setEvidence] = useState<Evidence>({});
  const findings = useMemo(()=>audit(snapshot,evidence),[snapshot,evidence]);
  const categories = [...new Set(findings.map(f=>f.category))].sort();
  const [severity,setSeverity] = useState("All");
  const [category,setCategory] = useState("All");
  const [expanded,setExpanded] = useState(false);
  const filtered = findings.filter(f=>(severity==="All" || f.status===severity) && (category==="All" || category===f.category));
  const counts = new Map(statuses.map(s=>[s,findings.filter(f=>f.status===s).length]));
  return <section className={styles.audit} aria-label="SEO audit findings">
    <header><h2>SEO audit</h2><span>{findings.length} checks</span></header>
    <div className={styles.filters}>
      <label>Severity <select aria-label="Severity" value={severity} onChange={e=>{setSeverity(e.target.value);setExpanded(false);}}>
        <option>All</option>{statuses.map(s=><option key={s} value={s}>{s} ({counts.get(s)})</option>)}</select></label>
      <label>Category <select aria-label="Category" value={category} onChange={e=>{setCategory(e.target.value);setExpanded(false);}}>
        <option>All</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
    </div>
    <div className={styles.chips}>{statuses.filter(s=>counts.get(s)).map(s=>
      <button key={s} data-status={s} aria-pressed={severity===s} title={"Filter "+s+" findings"} onClick={()=>{setSeverity(severity===s?"All":s);setExpanded(false);}}>{counts.get(s)} {s}</button>)}</div>
    {(expanded?filtered:filtered.slice(0,5)).map((f,i)=><details className={styles.finding} key={f.id+i}>
      <summary><span data-status={f.status}>{f.status}</span> {f.title}</summary>
      <div><small>{f.category} · {f.requirement} · {f.id}</small><p>{f.why}</p><p><b>Action</b> {f.fix}</p>
      <a href={f.source} target="_blank" rel="noreferrer">Official reference</a> · Reviewed {f.reviewed}</div>
    </details>)}
    {!filtered.length && <p>No matching findings.</p>}
    {filtered.length>5 && <button className={styles.more} onClick={()=>setExpanded(!expanded)}>{expanded?"Show first five":"Show all "+filtered.length+" findings"}</button>}
    {snapshot.facts?.partial===1 && <p>On-page checks sampled the first 2,000 body elements.</p>}
    <details className={styles.finding}><summary>Check deployment evidence</summary>
      <form onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        setEvidence({header:String(data.get("header")||"").trim(),robots:String(data.get("robots")||"").trim()||undefined,
          sitemapStatus:Number(data.get("sitemap"))||undefined});
      }}>
        <p>Use observations for this page. Values stay in this panel.</p>
        <label>X-Robots-Tag values, one per line<textarea name="header" maxLength={2000}/></label>
        <label>Origin’s robots.txt<textarea name="robots" maxLength={16000}/></label>
        <label>Observed sitemap HTTP status<input name="sitemap" type="number" min="100" max="599"/></label>
        <button className={styles.more}>Apply evidence</button>
        <p>Verify indexing in <a href="https://search.google.com/search-console/" target="_blank" rel="noreferrer">Search Console</a>, <a href="https://www.bing.com/webmasters/" target="_blank" rel="noreferrer">Bing Webmaster Tools</a> or <a href="https://webmaster.yandex.com/" target="_blank" rel="noreferrer">Yandex Webmaster</a>.</p>
      </form></details>
  </section>;
}
