import { useState } from "react";
import { differences, type Row, type Finding } from "./social";
import styles from "../components/SeoInspector.module.css";
import ui from "./SocialPreview.module.css";

export function Comparison({ a, b, title }: { a: Row[]; b: Row[]; title: string }) {
  const changes = differences(a, b);
  return (
    <details>
      <summary>
        {title} · {changes.length} differences
      </summary>
      {changes.map((r) => (
        <p key={r.key}>
          <strong>{r.key}</strong>
          <br />
          {r.left || "—"} → {r.right || "—"}
        </p>
      ))}
    </details>
  );
}

export function Findings({ findings }: { findings: Finding[] }) {
  const [filter, setFilter] = useState("All");
  return (
    <>
      <span>Error · observed defect &nbsp; Warning · potential risk &nbsp; Info · context or heuristic</span>
      <div className={ui.bar}>
        <strong>Findings · {findings.length}</strong>
        <select aria-label="Social severity" value={filter} onChange={(e) => setFilter(e.target.value)}>
          {["All", "Error", "Warning", "Info"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      {findings
        .filter((f) => filter === "All" || f.level === filter)
        .map((f, i) => (
          <details key={f.title + i}>
            <summary>
              <span
                className={
                  f.level === "Error" ? styles.error : f.level === "Warning" ? styles.warning : ui.info
                }
              >
                {f.level}
              </span>
              {f.title}
            </summary>
            <p>
              {f.impact} {f.fix}{" "}
              <a href={f.source} target="_blank" rel="noreferrer">
                Reference ↗
              </a>
            </p>
          </details>
        ))}
      {!findings.length && <span className={styles.ok}>No issues in the checks performed.</span>}
    </>
  );
}
