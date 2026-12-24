import { setupConsoleInterceptor } from "./interceptors/consoleInterceptor.js";
import { channel } from "node:diagnostics_channel";
import { errorMonitor } from "node:events";
import { WebSocket as NodeWebSocket } from "ws";
import { createTreeViewerBridge, isSensitiveKey, isSystemUrl } from "./shared.js";

// Observe each physical request at the transport, including requests delegated
// by fetch and Axios. Never attach data listeners to application streams.
export function startServerInspector(
  port = "__PORT__",
  projectId = "__PROJECT_ID__",
  socketConstructor = globalThis.WebSocket ?? NodeWebSocket,
) {
  if (process.env.NODE_ENV !== "development" && process.env.CODEINTUS_SERVER_DEBUG !== "1") return;
  const key = Symbol.for("codeintus.serverInspector");
  if (globalThis[key] || typeof socketConstructor !== "function") return;
  const bridge = createTreeViewerBridge(port, projectId, undefined, "server", socketConstructor);
  setupConsoleInterceptor(bridge, true);
  const requests = new WeakMap();
  const subscriptions = [];
  function listen(name, fn) {
    const ch = channel(name);
    const listener = (message) => {
      try {
        fn(message);
      } catch {
        /* diagnostics must never throw */
      }
    };
    ch.subscribe(listener);
    subscriptions.push(() => ch.unsubscribe(listener));
  }
  function headers(raw) {
    if (!raw) return {};
    if (typeof raw === "string")
      return Object.fromEntries(
        raw
          .trim()
          .split(/\r?\n/)
          .map((line) => {
            const split = line.indexOf(":");
            return [line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim()];
          }),
      );
    if (!Array.isArray(raw)) return raw;
    const result = Object.create(null);
    for (let i = 0; i + 1 < raw.length; i += 2) result[String(raw[i]).toLowerCase()] = String(raw[i + 1]);
    return result;
  }
  function begin(request, url, transport, rawHeaders) {
    if (
      requests.has(request) ||
      isSystemUrl(url) ||
      request.upgrade ||
      url.startsWith("http://127.0.0.1:" + port + "/agent?")
    )
      return;
    const event = {
      type: "network",
      id: bridge.uid(),
      timestamp: Date.now(),
      method: request.method,
      url,
      transport,
      requestHeaders: headers(rawHeaders),
      state: "pending",
    };
    requests.set(request, event);
    bridge.send(event);
  }
  function finish(request, error) {
    const event = requests.get(request);
    if (!event) return;
    requests.delete(request);
    // Redact structured values too, including escaped keys and objects. Never
    // send a partial JSON secret when a preview ends mid-string.
    for (const side of ["request", "response"]) {
      const field = side + "Body";
      if (!event[field] || !/json/i.test(event[side + "Headers"]?.["content-type"] ?? "")) continue;
      try {
        event[field] = JSON.stringify(
          JSON.parse(event[field], (key, value) => (isSensitiveKey(key) ? "[REDACTED]" : value)),
        );
      } catch {
        event[field] = "[unavailable: incomplete JSON]";
      }
    }
    const failed = event.status >= 400;
    bridge.send({
      ...event,
      httpStatus: event.status,
      state: error || failed ? "error" : "success",
      transportState: error ? "error" : "success",
      httpOutcome: event.status ? (failed ? "failure" : "success") : "unknown",
      duration: Date.now() - event.timestamp,
      error: error && bridge.safeSerialize(error, "networkResponse"),
    });
  }
  // Observe individual instances only. Preserve backpressure, callback arguments
  // and thrown errors, without putting response streams into flowing mode.
  function tap(target, method, inspect) {
    const original = target[method];
    if (typeof original !== "function") return;
    target[method] = function (...args) {
      try {
        inspect(...args);
      } catch {
        /* best-effort preview */
      }
      return Reflect.apply(original, this, args);
    };
  }

  function previewBody(request, field) {
    const decoder = new TextDecoder();
    let bytes = 0;
    return (chunk, encoding) => {
      const event = requests.get(request);
      if (!event || bytes >= bridge.config.maxBodyBytes) return;
      const raw = field === "requestBody" ? event.requestHeaders : event.responseHeaders;
      if (!/text\/|json|xml/i.test(raw?.["content-type"] ?? "") || raw["content-encoding"]) return;
      const remaining = bridge.config.maxBodyBytes - bytes;
      if (typeof chunk === "string") {
        chunk = Buffer.from(chunk.slice(0, remaining + 1), typeof encoding === "string" ? encoding : "utf8");
      }
      if (!ArrayBuffer.isView(chunk)) return;
      const count = Math.min(chunk.byteLength, remaining);
      const view = new Uint8Array(chunk.buffer, chunk.byteOffset, count);
      bytes += count;
      const text = (event[field] ?? "") + decoder.decode(view, { stream: true });
      event[field] =
        count < chunk.byteLength || text.length > bridge.config.maxBodyChars
          ? text.slice(0, bridge.config.maxBodyChars) + "…[truncated]"
          : text;
    };
  }

  listen("undici:request:create", ({ request }) => {
    begin(request, request.origin + request.path, "undici", request.headers);
    if (!requests.has(request)) return;
    // Node 20/22's bundled Undici lacks the bodyChunk* diagnostics.
    tap(request, "onBodySent", previewBody(request, "requestBody"));
    // Undici 8 renamed onData to onResponseData.
    tap(request, request.onResponseData ? "onResponseData" : "onData", previewBody(request, "responseBody"));
  });
  listen("undici:request:headers", ({ request, response }) => {
    const event = requests.get(request);
    if (event)
      Object.assign(event, { status: response.statusCode, responseHeaders: headers(response.headers) });
  });
  listen("undici:request:trailers", ({ request }) => finish(request));
  listen("undici:request:error", ({ request, error }) => finish(request, error));
  function nativeStart({ request }) {
    const existing = requests.get(request);
    if (existing) {
      existing.requestHeaders = request.getHeaders();
      return;
    }
    const transport = request.protocol === "https:" ? "https" : "http";
    begin(
      request,
      transport + "://" + request.getHeader("host") + request.path,
      transport,
      request.getHeaders(),
    );
    if (!requests.has(request)) return;
    request.once(errorMonitor, (error) => finish(request, error));
    const sent = previewBody(request, "requestBody");
    tap(request, "write", sent);
    tap(request, "end", sent);
    request.once("close", () => finish(request, new Error("Request closed")));
  }
  listen("http.client.request.created", nativeStart);
  listen("http.client.request.start", nativeStart);
  // A "response" listener would prevent Node from draining ignored responses.
  listen("http.client.response.finish", ({ request, response }) => {
    const event = requests.get(request);
    if (!event) return;
    Object.assign(event, { status: response.statusCode, responseHeaders: response.headers });
    response.once("close", () =>
      finish(request, response.complete ? undefined : new Error("Response interrupted")),
    );
    response.once("end", () => finish(request));
    tap(response, "push", previewBody(request, "responseBody"));
  });
  listen("http.client.request.error", ({ request, error }) => finish(request, error));
  globalThis[key] = () => {
    subscriptions.forEach((unsubscribe) => unsubscribe());
    bridge.dispose();
    delete globalThis[key];
  };
  return globalThis[key];
}
