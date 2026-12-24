import type { GraphCatalogItem, GraphStatsResult } from "../../../../../axios/graph/graphApi";
import styles from "./ProjectGraph.module.css";

interface GraphLeftNavigatorProps {
  open: boolean;
  kind: "directory" | "file" | "symbol" | "external_package";
  items: GraphCatalogItem[];
  loading: boolean;
  stats: GraphStatsResult | null;
  selectedNodeId: string | null;
  onKindChange: (kind: "directory" | "file" | "symbol" | "external_package") => void;
  onSelectCatalogItem: (nodeId: string) => void;
  onClose: () => void;
}

const CATALOG_TABS: Array<{ key: GraphLeftNavigatorProps["kind"]; label: string }> = [
  { key: "directory", label: "Dirs" },
  { key: "file", label: "Files" },
  { key: "symbol", label: "Syms" },
  { key: "external_package", label: "Pkgs" },
];

export const GraphLeftNavigator = ({
  open,
  kind,
  items,
  loading,
  stats,
  selectedNodeId,
  onKindChange,
  onSelectCatalogItem,
  onClose,
}: GraphLeftNavigatorProps) => {
  if (!open) return null;

  return (
    <aside className={styles.leftPanel} data-testid="graph-left-navigator">
      <div className={styles.panelHeader}>
        <span>Navigator</span>
        <button type="button" className={styles.btn} aria-label="Close graph navigator" onClick={onClose} style={{ height: 20, padding: "0 5px" }}>
          ×
        </button>
      </div>

      {stats && (
        <div
          style={{
            padding: "5px 8px",
            borderBottom: "1px solid var(--line)",
            fontSize: "var(--caption)",
            color: "var(--muted)",
            display: "flex",
            flexWrap: "wrap",
            gap: "4px 8px",
          }}
        >
          <span>{stats.fileNodeCount} files</span>
          <span>{stats.symbolNodeCount} syms</span>
          <span>{stats.externalPackageNodeCount} pkgs</span>
        </div>
      )}

      <div className={styles.catalogTabs}>
        {CATALOG_TABS.map((t) => (
          <button
            key={t.key}
            aria-pressed={kind === t.key}
            type="button"
            className={`${styles.catalogTab} ${kind === t.key ? styles.catalogTabActive : ""}`}
            onClick={() => onKindChange(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.scrollList}>
        {loading ? (
          <div style={{ padding: 10, color: "var(--muted)", fontSize: 11 }}>Loading catalog…</div>
        ) : items.length === 0 ? (
          <div style={{ padding: 10, color: "var(--muted)", fontSize: 11 }}>No items indexed.</div>
        ) : (
          items.map(({ node, inDegree, outDegree }) => (
            <button
              key={node.nodeId}
              aria-pressed={selectedNodeId === node.nodeId}
              type="button"
              className={`${styles.listItemBtn} ${
                selectedNodeId === node.nodeId ? styles.listItemActive : ""
              }`}
              onClick={() => onSelectCatalogItem(node.nodeId)}
              title={node.relativePath ?? node.label}
            >
              <span style={{ color: "var(--text)", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {node.label}
              </span>
              <span className={styles.listItemSub}>
                {node.relativePath ?? node.symbolKind ?? node.packageName ?? node.nodeType}
                {(inDegree > 0 || outDegree > 0) ? ` (${inDegree}↓/${outDegree}↑)` : ""}
              </span>
            </button>
          ))
        )}
      </div>
    </aside>
  );
};
