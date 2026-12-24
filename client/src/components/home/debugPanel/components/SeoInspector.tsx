import { SocialPreview } from "../seo/SocialPreview";
import type { SeoSnapshot } from "../../../../redux/debugSlice/types";
import { CopyButton } from "./CopyButton/CopyButton";
import { JsonOrText } from "./JsonOrText/JsonOrText";
import { AuditSummary, Disclaimer } from "../seo/AuditSummary";
import styles from "./SeoInspector.module.css";

const sections = [
  ["Page", "M4 3h8l4 4v11H4z M12 3v5h4"],
  ["Search", "M14 14l4 4 M15 9a6 6 0 1 1-12 0 6 6 0 0 1 12 0"],
  ["Open Graph", "M6 10l8-5 M6 10l8 5 M6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M18 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M18 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0"],
  ["Twitter Card", "M2 4h16v12H2z M5 8h4v4H5z M12 8h3 M12 11h3"],
  ["Hreflang", "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M2 10h16 M10 2q-7 8 0 16 7-8 0-16"],
  ["JSON-LD", "M7 3H6q-2 0-2 2v2q0 3-2 3 2 0 2 3v2q0 2 2 2h1 M13 3h1q2 0 2 2v2q0 3 2 3-2 0-2 3v2q0 2-2 2h-1"],
] as const;

function isLink(value: string) {
  if (!/^https?:\/\/\S+$/i.test(value)) return false;
  try { return Boolean(new URL(value).hostname); } catch { return false; }
}

type Row = SeoSnapshot["rows"][number];

function MetadataRow({ row }: { row: Row }) {
  const counter = row.section === "Search" && (row.key === "Title" || row.key === "Description");
  const isError = /invalid|conflict|expected/i.test(row.issue);
  return <div className={styles.row}>
    <dt>{row.key}</dt>
    <dd>
      <div className={styles.value}>
        {row.section === "JSON-LD" && row.value
          ? <div className={styles.json}><JsonOrText value={row.value} collapsed={2} /></div>
          : isLink(row.value)
            ? <a href={row.value} target="_blank" rel="noopener noreferrer">{row.value}</a>
            : row.value || <span className={styles.muted}>{row.key==="Canonical" && !row.issue?"Not declared (optional)":"—"}</span>}
      </div>
      {(row.issue || counter) && <div className={styles.annotations}>
        {row.issue && <span className={isError ? styles.error : styles.warning}>
          <span aria-hidden="true">{isError ? "×" : "⚠"}</span> {row.issue}
        </span>}
        {counter && <span>{Array.from(row.value).length} chars</span>}
      </div>}
      <div className={styles.copy}><CopyButton text={row.value} compactLabel={`Copy ${row.key}`} /></div>
    </dd>
  </div>;
}

export function SeoInspector({ snapshot }: { snapshot?: SeoSnapshot }) {
  if (!snapshot) return <div className={styles.panel}><SocialPreview/><p className={styles.empty}>Waiting for metadata from a browser agent…</p><Disclaimer /></div>;
  return <div className={styles.panel}>
    <AuditSummary key={JSON.stringify([snapshot.id,snapshot.routeRevision,snapshot.rows.find(r=>r.key==="URL")?.value,snapshot.rows.find(r=>r.key==="Language")?.value])} snapshot={snapshot}/>
    <SocialPreview snapshot={snapshot}/>
    {snapshot.limited && <p className={styles.notice}>Showing a bounded preview. Additional metadata may be omitted.</p>}
    {sections.map(([section, icon]) => {
      const rows = snapshot.rows.filter(row => row.section === section).map(row =>
        row.key==="Canonical" && row.issue==="Missing" ? {...row,issue:""} : row);
      const issues = rows.filter(row => row.issue);
      return <details className={styles.section} data-metadata-section={section} key={section} open={section === "Page" || section === "Search"}>
        <summary>
          <span className={styles.chevron} aria-hidden="true" />
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={icon} /></svg>
          <span>{section}</span><span className={styles.count}>{rows.length}</span>
          {issues.length ? <span className={`${styles.status} ${issues.some(row => /invalid|conflict|expected/i.test(row.issue)) ? styles.error : styles.warning}`}>
            {issues.length} flagged
          </span> : rows.length > 0 && section!=="Twitter Card" && <span className={`${styles.status} ${styles.ok}`} aria-label="No reported field issues" title="No reported field issues">✓</span>}
        </summary>
        {rows.length ? <dl>{rows.map((row,i) => <MetadataRow key={i} row={row} />)}</dl> : <p className={styles.empty}>No entries found.</p>}
      </details>;
    })}
    <Disclaimer />
  </div>;
}
