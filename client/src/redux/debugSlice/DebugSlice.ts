import { createSlice, createSelector, type PayloadAction } from "@reduxjs/toolkit";
import {
  isReduxEventType,
  type DebugEvent,
  type RuntimeEvent,
  type RuntimeInfo,
  type SeoSnapshot,
  validSeoSnapshot,
  type DebugFilter,
  type DebugState,
  type AgentStatus,
  type ConnectionStatus,
  type StreamGapSummary,
} from "./types";
import type { RootState } from "../Store";

const MAX_EVENTS = 500;

function isSupportedRuntimeEvent(event: unknown): event is DebugEvent {
  if (!event || typeof event !== "object") return false;
  const candidate = event as { id?: unknown; type?: unknown };
  if (typeof candidate.id !== "string" || typeof candidate.type !== "string") {
    return false;
  }
  return !isReduxEventType(candidate.type);
}

const initialState: DebugState = {
  agentStatus: "not-installed",
  agentError: null,
  connectionStatus: "disconnected",
  events: [],
  runtimes: [],
  seoSnapshots: [],
  filter: "all",
  installedInFile: null,
  streamGap: null,
  disconnectReason: null,
};

function rememberSeo(state: DebugState, snapshot: SeoSnapshot) {
  if (!validSeoSnapshot(snapshot)) return;
  state.seoSnapshots = [snapshot, ...state.seoSnapshots.filter(s => s.streamId !== snapshot.streamId)].slice(0, 32);
}

const debugSlice = createSlice({
  name: "debug",
  initialState,
  reducers: {
    setAgentStatus(state, action: PayloadAction<AgentStatus>) {
      state.agentStatus = action.payload;
      if (action.payload !== "error") {
        state.agentError = null;
      }
    },
    setAgentError(state, action: PayloadAction<string>) {
      state.agentStatus = "error";
      state.agentError = action.payload;
    },
    setInstalledInFile(state, action: PayloadAction<string>) {
      state.installedInFile = action.payload;
      state.agentStatus = "installed";
    },
    setConnectionStatus(state, action: PayloadAction<ConnectionStatus>) {
      state.connectionStatus = action.payload;
      if (action.payload !== "connected") {
        state.runtimes = [];
        state.seoSnapshots = [];
        state.selectedStream = undefined;
      }
    },
    setRuntimes(state, action: PayloadAction<RuntimeInfo[]>) {
      state.runtimes = action.payload;
      state.seoSnapshots = state.seoSnapshots.filter(s =>
        state.runtimes.some(r => !s.streamId || r.streamId === s.streamId));
      if (!state.runtimes.some(r => r.streamId === state.selectedStream)) {
        state.selectedStream = undefined;
      }
    },
    selectStream(state, action: PayloadAction<string | undefined>) {
      state.selectedStream = action.payload;
    },
    addEvent(state, action: PayloadAction<RuntimeEvent>) {
      const incoming = action.payload;
      if (incoming?.type === "seo") {
        rememberSeo(state, incoming);
        return;
      }
      if (!isSupportedRuntimeEvent(incoming)) return;
      const existingIdx = state.events.findIndex((e) => e.id === incoming.id);
      if (existingIdx !== -1) {
        // Обновляем на месте (network: pending → success/error)
        state.events[existingIdx] = incoming;
      } else {
        // Новые события в начало; обрезаем до MAX_EVENTS
        state.events.unshift(incoming);
        if (state.events.length > MAX_EVENTS) {
          state.events.length = MAX_EVENTS;
        }
      }
    },
    addEventsBatch(state, action: PayloadAction<RuntimeEvent[]>) {
      const batch = action.payload;
      if (!Array.isArray(batch) || batch.length === 0) return;

      // Local transient lookup (not stored in Redux state)
      const existingIdxById: Record<string, number> = Object.create(null);
      for (let i = 0; i < state.events.length; i++) {
        existingIdxById[state.events[i].id] = i;
      }

      const newItems: DebugEvent[] = [];
      const newIdxById: Record<string, number> = Object.create(null);

      for (let i = 0; i < batch.length; i++) {
        const incoming = batch[i];
        if (incoming?.type === "seo") {
          rememberSeo(state, incoming);
          continue;
        }
        // Ignore unimplemented redux.* events before capacity accounting
        if (!isSupportedRuntimeEvent(incoming)) continue;

        const existingIdx = existingIdxById[incoming.id];
        if (existingIdx !== undefined) {
          state.events[existingIdx] = incoming;
          continue;
        }

        const pendingNewIdx = newIdxById[incoming.id];
        if (pendingNewIdx !== undefined) {
          newItems[pendingNewIdx] = incoming;
          continue;
        }

        newIdxById[incoming.id] = newItems.length;
        newItems.push(incoming);
      }

      if (newItems.length > 0) {
        // Newest-first order, matching sequential unshift semantics
        newItems.reverse();
        const combined = newItems.concat(state.events);
        if (combined.length > MAX_EVENTS) {
          combined.length = MAX_EVENTS;
        }
        state.events = combined;
      }
    },
    clearEvents(state) {
      state.events = [];
    },
    setFilter(state, action: PayloadAction<DebugFilter>) {
      state.filter = action.payload;
    },
    recordStreamGap(state, action: PayloadAction<StreamGapSummary>) {
      const incoming = action.payload;
      if (state.streamGap) {
        state.streamGap.droppedEvents += incoming.droppedEvents;
        state.streamGap.droppedBytes += incoming.droppedBytes;
        state.streamGap.droppedFrames += incoming.droppedFrames;
        state.streamGap.timestamp = incoming.timestamp;
        if (incoming.firstDroppedSequence != null && state.streamGap.firstDroppedSequence == null) {
          state.streamGap.firstDroppedSequence = incoming.firstDroppedSequence;
        }
        if (incoming.lastDroppedSequence != null) {
          state.streamGap.lastDroppedSequence = incoming.lastDroppedSequence;
        }
        state.streamGap.acknowledged = false;
      } else {
        state.streamGap = { ...incoming, acknowledged: false };
      }
    },
    acknowledgeStreamGap(state) {
      if (state.streamGap) {
        state.streamGap.acknowledged = true;
      }
    },
    setDisconnectReason(state, action: PayloadAction<string | null>) {
      state.disconnectReason = action.payload;
    },
  },
});

export const {
  setAgentStatus,
  setAgentError,
  setInstalledInFile,
  setConnectionStatus,
  setRuntimes,
  selectStream,
  addEvent,
  addEventsBatch,
  clearEvents,
  setFilter,
  recordStreamGap,
  acknowledgeStreamGap,
  setDisconnectReason,
} = debugSlice.actions;

// ─── Selectors ────────────────────────────────────────────────────────────────

export const selectAgentStatus      = (s: RootState) => s.debugReducer.agentStatus;
export const selectAgentError       = (s: RootState) => s.debugReducer.agentError;
export const selectConnectionStatus = (s: RootState) => s.debugReducer.connectionStatus;
export const selectAllEvents        = (s: RootState) => s.debugReducer.events;
export const selectFilter           = (s: RootState) => s.debugReducer.filter;
export const selectInstalledFile    = (s: RootState) => s.debugReducer.installedInFile;
export const selectStreamGap        = (s: RootState) => s.debugReducer.streamGap;
export const selectDisconnectReason = (s: RootState) => s.debugReducer.disconnectReason;

const selectStreamEvents = createSelector(
  selectAllEvents,
  (s: RootState) => s.debugReducer.selectedStream,
  (events, id) => id ? events.filter(e => "streamId" in e && e.streamId === id) : events,
);

export const selectFilteredEvents = createSelector(
  selectStreamEvents,
  selectFilter,
  (events, filter) => {
    if (filter === "seo") return [];
    if (filter === "console") return events.filter((e: DebugEvent) => e.type === "console");
    if (filter === "network") return events.filter((e: DebugEvent) => e.type === "network");
    if (events.every((e: DebugEvent) => !isReduxEventType(e.type))) return events;
    return events.filter((e: DebugEvent) => !isReduxEventType(e.type));
  }
);

export interface FilterCounts {
  all: number;
  console: number;
  network: number;
}

export const selectFilterCounts = createSelector(
  selectStreamEvents,
  (events): FilterCounts => {
    let consoleCount = 0;
    let networkCount = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === "console") consoleCount++;
      else if (ev.type === "network") networkCount++;
    }
    return {
      all: consoleCount + networkCount,
      console: consoleCount,
      network: networkCount,
    };
  }
);

export const selectAvailableNetworkMethods = createSelector(
  selectStreamEvents,
  (events): string[] => {
    const methods = new Set<string>();
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === "network" && e.method) {
        methods.add(e.method.toUpperCase());
      }
    }
    return Array.from(methods).sort();
  }
);

export default debugSlice.reducer;
