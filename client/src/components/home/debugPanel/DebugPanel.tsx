import { CorsProxy } from "./components/CorsProxy";
import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { useDispatch } from "react-redux";
import type { AppDispatch } from "../../../redux/Store";
import {
  clearEvents,
  selectStream,
  setFilter,
  selectAllEvents,
  selectFilter,
  selectFilteredEvents,
  selectFilterCounts,
  selectAvailableNetworkMethods,
} from "../../../redux/debugSlice/DebugSlice";
import { useAppSelector } from "../../../hooks/redux/useRedux";
import type { TimelineExpansionController } from "./utils/types";
import { applicationRuntimes, capabilities, runtimeLabel } from "./utils/capabilities";
import { FILTERS } from "./utils/filters";
import { TimelineItem } from "./components/TimelineItem/TimelineItem";
import { EmptyState } from "./components/EmptyState/EmptyState";
import { TypesPanel } from "./components/TypesPanel/TypesPanel";
import { StreamGapBanners } from "./components/StreamGapBanners/StreamGapBanners";
import { SeoInspector } from "./components/SeoInspector";
import { useVirtualTimeline } from "./hooks/useVirtualTimeline";
import { useTimelineExpansionState } from "./hooks/useTimelineExpansionState";
import { useExternalEditor } from "../../../hooks/useExternalEditor";
import styles from "./DebugPanel.module.css";

export interface DebugPanelProps {
  expansion?: TimelineExpansionController;
}

export const DebugPanel = ({ expansion: externalExpansion }: DebugPanelProps = {}) => {
  const dispatch = useDispatch<AppDispatch>();
  const allEvents = useAppSelector(selectAllEvents);
  const filter = useAppSelector(selectFilter);
  const runtimes = useAppSelector(s => s.debugReducer.runtimes);
  const selected = useAppSelector(s => s.debugReducer.selectedStream);
  const connection = useAppSelector(s => s.debugReducer.connectionStatus);
  const agent = useAppSelector(s => s.debugReducer.agentStatus);
  const snapshots = useAppSelector(s => s.debugReducer.seoSnapshots);
  const active = applicationRuntimes(runtimes, selected);
  const seo = snapshots.find(snapshot =>
    !snapshot.streamId || active.some(r => r.streamId === snapshot.streamId));
  const support = capabilities(active, !!seo);
  const connected = active.length > 0;
  const status = connected ? "Connected" : agent === "not-installed" ? "No agent"
    : agent === "error" ? "Agent error" : agent === "installing" ? "Installing…"
    : connection === "connected" ? "Waiting for app" : connection;
  const labels = [...new Set(active.map(runtimeLabel))].join("   /   ");
  useEffect(() => {
    if (filter === "seo" && !support.seo) dispatch(setFilter("all"));
  }, [dispatch, filter, support.seo]);
  const filteredEvents = useAppSelector(selectFilteredEvents);
  const filterCounts = useAppSelector(selectFilterCounts);
  const availableMethods = useAppSelector(selectAvailableNetworkMethods);
  const { openInEditor } = useExternalEditor();

  const [searchQuery, setSearchQuery] = useState("");
  const [typesOpen, setTypesOpen] = useState(false);
  const [networkRuntime, setNetworkRuntime] = useState("all");
  const [consoleRuntime, setConsoleRuntime] = useState("all");
  const runtime = !support.runtimeFilter ? "all" : filter === "console" ? consoleRuntime : networkRuntime;
  const setRuntime = filter === "console" ? setConsoleRuntime : setNetworkRuntime;
  const [selectedMethods, setSelectedMethods] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedMethods(new Set());
    setNetworkRuntime("all");
    setConsoleRuntime("all");
  }, [selected, support.runtimeFilter]);

  // Fallback internal state keeps standalone DebugPanel mounts working while
  // letting Home own expansion state across Files/Debug view navigation.
  const internalExpansion = useTimelineExpansionState({
    events: allEvents,
    enabled: !externalExpansion,
  });
  const expansion = externalExpansion ?? internalExpansion;

  const methodFiltered = useMemo(() => {
    if (filter === "console") {
      return filteredEvents.filter(e => e.type === "console" &&
        (runtime === "all" || runtime === (e.runtime ?? "client")));
    }
    if (filter !== "network") {
      return filteredEvents;
    }
    return filteredEvents.filter((e) => {
      if (e.type !== "network") return false;
      return (runtime === "all" || runtime === (e.runtime ?? "client")) &&
        (!selectedMethods.size || (e.method && selectedMethods.has(e.method.toUpperCase())));
    });
  }, [filteredEvents, filter, selectedMethods, runtime]);

  const events = useMemo(() => {
    if (!searchQuery) return methodFiltered;
    const query = searchQuery.toLowerCase();
    return methodFiltered.filter((event) => {
      if (event.type === "console") {
        return event.args.some((arg) =>
          (typeof arg === "object" ? JSON.stringify(arg) : String(arg)).toLowerCase().includes(query)
        );
      }
      if (event.type === "network") {
        return (
          event.url.toLowerCase().includes(query) ||
          (event.method && event.method.toLowerCase().includes(query))
        );
      }
      return false;
    });
  }, [methodFiltered, searchQuery]);

  const {
    containerRef,
    visibleItems,
    topSpacerHeight,
    bottomSpacerHeight,
    newEventsCount,
    scrollToTop,
    handleMeasure,
    handleScroll,
  } = useVirtualTimeline({ items: events });

  return (
    <div className={styles.container}>
      <div className={styles.connection} role="status">
        <h1>Runtime inspector</h1>
        <strong className={connected ? styles.live : undefined}>{status}</strong>
        {runtimes.length > 1 && runtimes.some(r => r.streamId) && (
          <select aria-label="Connected application" value={selected ?? ""}
            onChange={e => dispatch(selectStream(e.target.value || undefined))}>
            <option value="">All connections ({runtimes.length})</option>
            {runtimes.map((r,i) => r.streamId && <option key={i} value={r.streamId}>{i+1}. {runtimeLabel(r)}</option>)}
          </select>
        )}
        <span>{labels}</span>
      </div>
      <div className={styles.header}>
        <div className={styles.filterBar} role="group" aria-label="Inspectors">
          {FILTERS.filter(f => f.key !== "seo" || support.seo).map(f => {
            const count = f.key === "seo" ? 0 : filterCounts[f.key] ?? 0;
            return <button key={f.key} data-testid={`debug-tab-${f.key}`}
              aria-label={f.label} aria-pressed={filter === f.key}
              className={`${styles.filterBtn} ${filter === f.key ? styles.filterBtnActive : ""}`}
              onClick={() => dispatch(setFilter(f.key))}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={{all:"M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v5H3z M14 15h7v5h-7z", network:"M2 12h5l3-8 4 16 3-8h5", console:"M4 6l6 6-6 6m9 0h7",seo:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6"}[f.key]} />
              </svg>
              {f.key === "seo" ? "SEO" : f.label}
              {count > 0 && <span className={styles.filterCount}>{count}</span>}
            </button>;
          })}
        </div>
        {filter !== "seo" && <input type="search" className={styles.searchInput}
          placeholder="Search activity" aria-label="Search activity" value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)} />}
        {filter !== "seo" && <div className={styles.headerActions}>
          <button
            className={`${styles.iconBtn} ${typesOpen ? styles.typesBtnActive : ""}`}
            aria-expanded={typesOpen} aria-label="Open Types panel" title="Open Types panel"
            onClick={() => setTypesOpen((v) => !v)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="16 18 22 12 16 6" />
              <polyline points="8 6 2 12 8 18" />
            </svg>
          </button>
          <button
            className={styles.iconBtn}
            aria-label="Clear activity" title="Clear"
            onClick={() => {
              dispatch(clearEvents());
              expansion.clearAll();
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14H6L5 6" />
              <path d="M10 11v6M14 11v6" />
              <path d="M9 6V4h6v2" />
            </svg>
          </button>
        </div>}
      </div>

      <StreamGapBanners />
      {filter === "network" && support.proxy && <CorsProxy />}
      <div className={styles.tools}>
      {support.runtimeFilter && (filter === "network" || filter === "console") && (
        <label>Runtime <select aria-label="Runtime" value={runtime} onChange={event => setRuntime(event.target.value)}>
          <option value="all">All</option><option value="client">Client</option><option value="server">Server</option>
        </select></label>
      )}

      {filter === "network" && availableMethods.length > 0 && (
        <div className={styles.methodsBar}>
          {availableMethods.map((method) => (
            <label key={method} className={styles.methodCheckbox}>
              <input
                type="checkbox"
                checked={selectedMethods.has(method)}
                onChange={(e) => {
                  const next = new Set(selectedMethods);
                  if (e.target.checked) {
                    next.add(method);
                  } else {
                    next.delete(method);
                  }
                  setSelectedMethods(next);
                }}
              />
              <span>{method}</span>
            </label>
          ))}
        </div>
      )}

      </div>
      {newEventsCount > 0 && (
        <button
          className={styles.newEventsBadge}
          onClick={scrollToTop}
          title="Click to jump to newest events"
        >
          ↓ {newEventsCount} new event{newEventsCount === 1 ? "" : "s"}
        </button>
      )}

      {filter === "seo" && support.seo && <SeoInspector snapshot={seo} />}
      {filter !== "seo" && <div className={styles.columns} aria-hidden="true">
        <span>Time</span><span>{filter === "console" ? "Level" : filter === "network" ? "Method" : "Event"}</span>
        <span>{filter === "console" ? "Message" : filter === "network" ? "Request" : "Activity"}</span>
        <span>Runtime</span><span>{filter === "console" ? "Delta" : "Duration"}</span>
      </div>}
      <div style={filter === "seo" ? {display:"none"} : undefined}
        ref={containerRef}
        className={styles.timeline}
        onScroll={handleScroll}
      >
        {events.length === 0 ? (
          <EmptyState status={status} connected={connected}
            filtered={!!searchQuery || runtime !== "all" || (filter === "network" && !!selectedMethods.size)} />
        ) : (
          <>
            <div style={{ height: topSpacerHeight, flexShrink: 0 }} />
            {visibleItems.map(({ event, index }) => (
              <TimelineItem
                key={event.id}
                event={event}
                prevTs={events[index + 1]?.timestamp}
                isOpen={expansion.expandedIds.has(event.id)}
                uiState={expansion.uiStateById.get(event.id)}
                onToggle={expansion.toggleExpanded}
                onTabChange={expansion.setItemTab}
                onResponseViewChange={expansion.setItemResponseView}
                onJsonPathToggle={expansion.toggleJsonPath}
                onMeasure={handleMeasure}
                onOpenSource={async (location) => {
                  const opened = await openInEditor({
                    projectId: location.projectId,
                    relativePath: location.relativePath,
                    line: location.line,
                    column: location.column,
                  });
                  if (!opened && navigator.clipboard) {
                    await navigator.clipboard.writeText(
                      `${location.relativePath}:${location.line}:${location.column}`
                    ).catch(() => {});
                  }
                }}
              />
            ))}
            <div style={{ height: bottomSpacerHeight, flexShrink: 0 }} />
          </>
        )}
      </div>

      {typesOpen &&
        createPortal(
          <TypesPanel
            initialTab="custom"
            onClose={() => setTypesOpen(false)}
          />,
          document.body,
        )}
    </div>
  );
};
