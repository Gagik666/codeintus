// ─── Event types ─────────────────────────────────────────────────────────────

export type ConsoleLevel = "debug" | "log" | "info" | "warn" | "error";
export type NetworkTransport = "fetch" | "xhr" | "axios" | "websocket" | "undici" | "http" | "https";
export type NetworkStatus = "pending" | "success" | "error";
export interface NetworkSourceLocation {
  projectId: string;
  relativePath: string;
  line: number;
  column: number;
  functionName?: string;
  resolution: "source_map" | "metro_symbolication" | "raw_runtime_frame";
}
export type ReduxEventType =
  | "redux.action"
  | "redux.state_diff"
  | "redux.snapshot";

export interface ConsoleEvent {
  streamId?: string;
  id: string;
  type: "console";
  level: ConsoleLevel;
  runtime?: "client" | "server";
  args: unknown[];
  timestamp: number;
}

export interface NetworkEvent {
  streamId?: string;
  proxied?: boolean;
  proxyError?: string;
  cors?: "confirmed" | "suspected";
  transportState?: "pending" | "success" | "error" | "aborted";
  error?: { name?: string; message?: string } | string;
  runtime?: "client" | "server";
  id: string;
  type: "network";
  transport: NetworkTransport;
  method?: string;
  url: string;
  status?: number;
  statusText?: string;
  duration?: number;
  requestBody?: unknown;
  responseBody?: unknown;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  state: NetworkStatus;
  timestamp: number;
  sourceLocation?: NetworkSourceLocation;
}

export interface ReduxActionDescriptor {
  type: string;
  payload?: unknown;
  meta?: unknown;
  error?: boolean;
}

export interface ReduxEvent {
  id: string;
  type: ReduxEventType;
  sequence?: number;
  timestamp: number;
  actionType?: string;
  action?: ReduxActionDescriptor | Record<string, unknown>;
  payload?: unknown;
  meta?: unknown;
  diff?: unknown;
  changedSlices?: string[];
  state?: unknown;
  snapshot?: unknown;
  summary?: string;
  duration?: number;
  correlationId?: string;
  storeId?: string;
}

export interface ErrorEvent {
  id: string;
  type: "error";
  message: string;
  stack?: string;
  source?: string;
  timestamp: number;
}

export type DebugEvent = ConsoleEvent | NetworkEvent | ReduxEvent;
export interface SeoSnapshot {
  streamId?: string;
  routeRevision?: number;
  facts?: Record<string,number>;
  type: "seo";
  id: string;
  timestamp: number;
  limited: boolean;
  rows: { section: string; key: string; value: string; issue: string }[];
}
export type RuntimeEvent = DebugEvent | SeoSnapshot;

export function validSeoSnapshot(event: SeoSnapshot) {
  return typeof event.id === "string" && Number.isFinite(event.timestamp) && Array.isArray(event.rows) &&
    event.rows.length <= 100 && event.rows.every(row => row && [row.section,row.key,row.value,row.issue].every(v => typeof v === "string"));
}

export function isReduxEvent(event: DebugEvent): event is ReduxEvent {
  return isReduxEventType(event.type);
}

export function isReduxEventType(eventType: unknown): eventType is ReduxEventType {
  return (
    eventType === "redux.action" ||
    eventType === "redux.state_diff" ||
    eventType === "redux.snapshot"
  );
}

// ─── Filter ──────────────────────────────────────────────────────────────────

export type DebugFilter = "all" | "console" | "network" | "seo";

// ─── Agent state ─────────────────────────────────────────────────────────────

export type AgentStatus =
  | "not-installed"
  | "installing"
  | "installed"
  | "error";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

// ─── Stream Gap ──────────────────────────────────────────────────────────────

export interface StreamGapSummary {
  droppedEvents: number;
  droppedBytes: number;
  droppedFrames: number;
  firstDroppedSequence?: number | null;
  lastDroppedSequence?: number | null;
  timestamp: number;
  acknowledged?: boolean;
}

// ─── Slice state ─────────────────────────────────────────────────────────────

export interface RuntimeInfo {
  platform: "Web" | "React Native" | "Node.js" | "Next.js client" | "Next.js server" | "Unknown";
  streamId?: string;
  os?: string;
  device?: string;
  browser?: string;
  engine?: string;
}

export interface DebugState {
  runtimes: RuntimeInfo[];
  selectedStream?: string;
  seoSnapshots: SeoSnapshot[];
  agentStatus: AgentStatus;
  agentError: string | null;
  connectionStatus: ConnectionStatus;
  events: DebugEvent[];
  filter: DebugFilter;
  /** Файл куда был инжектирован import агента */
  installedInFile: string | null;
  streamGap: StreamGapSummary | null;
  disconnectReason: string | null;
}
