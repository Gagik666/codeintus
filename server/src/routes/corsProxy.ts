import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";
import type { WebSocket } from "ws";
import { enforceLocalApiHttpSecurity, type LocalApiSecurityConfig } from "../skills/localApiSecurity";
import { normalizeExactHttpOrigin, type UiOriginPolicy } from "../utils/security/uiOriginPolicy";
import { publicAddress, publicUrl } from "../utils/security/publicResource";

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const requestHeaders = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "content-language",
  "if-match",
  "if-none-match",
  "if-modified-since",
  "if-unmodified-since",
  "range",
  "idempotency-key",
  "x-api-key",
  "x-request-id",
  "x-requested-with",
  "prefer",
];
const responseHeaders = [
  "content-type",
  "content-encoding",
  "content-language",
  "content-range",
  "content-disposition",
  "etag",
  "last-modified",
  "retry-after",
  "x-request-id",
  "accept-ranges",
  "ratelimit-limit",
  "ratelimit-remaining",
  "ratelimit-reset",
];
const controls = ["x-ct-session", "x-ct-target"];
const lifetime = 30 * 60_000;

function apiOrigin(value: unknown) {
  if (typeof value !== "string" || !normalizeExactHttpOrigin(value) || value.includes("*")) throw Error();
  const url = publicUrl(value);
  if (url.protocol !== "https:") throw Error();
  return url.origin;
}

export function corsProxyAvailable(env: NodeJS.ProcessEnv, localDashboard = false) {
  return (
    env.CODEINTUS_CORS_PROXY !== "0" && (env.NODE_ENV === "development" || (localDashboard && !env.NODE_ENV))
  );
}

export function createCorsProxy(
  policy: UiOriginPolicy,
  security: LocalApiSecurityConfig,
  projectId: string,
  available: boolean,
) {
  const agents = new Map<WebSocket, { origin: string; token?: string }>();
  const active = new Set<AbortController>();
  let appOrigin = "";
  let origins: string[] = [];
  let expiresAt = 0;
  let timer: NodeJS.Timeout | undefined;
  const validHost = (req: IncomingMessage) =>
    req.socket.remoteAddress === "127.0.0.1" &&
    ["localhost", "127.0.0.1"].some((host) => req.headers.host === host + ":" + policy.port);
  const enabled = () => available && Date.now() < expiresAt;
  const isAppOrigin = (origin: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) &&
    normalizeExactHttpOrigin(origin) === origin &&
    new URL(origin).port !== String(policy.port) &&
    !policy.isAllowedOrigin(origin);

  function publish(socket: WebSocket) {
    const agent = agents.get(socket);
    if (!agent || socket.readyState !== 1) return;
    agent.token = enabled() && agent.origin === appOrigin ? randomBytes(32).toString("hex") : undefined;
    socket.send(
      JSON.stringify({
        kind: "protocol_control",
        action: "cors_proxy",
        ...(agent.token ? { token: agent.token, origins, expiresAt } : {}),
      }),
    );
  }
  function connect(socket: WebSocket, req: IncomingMessage, id: string) {
    if (
      !available ||
      id !== projectId ||
      !validHost(req) ||
      !req.headers.origin ||
      !isAppOrigin(req.headers.origin)
    )
      return;
    agents.set(socket, { origin: req.headers.origin });
    socket.once("close", () => agents.delete(socket));
    if (enabled()) publish(socket);
  }
  function reset() {
    clearTimeout(timer);
    expiresAt = 0;
    appOrigin = "";
    origins = [];
    for (const controller of active) controller.abort();
    agents.forEach((agent, socket) => {
      if (agent.token) publish(socket);
    });
  }

  const configure: RequestHandler = (req, res) => {
    res.set("Cache-Control", "no-store");
    if (
      !validHost(req) ||
      !policy.isAllowedOrigin(req.headers.origin) ||
      !policy.validateLaunchOriginHeaders(req).allowed
    ) {
      res.status(403).json({ message: "Use the local CodeIntus dashboard to manage the proxy." });
      return;
    }
    if (!enforceLocalApiHttpSecurity(req, res, security)) return;
    const connectedOrigins = [
      ...new Set(
        Array.from(agents)
          .filter(([socket]) => socket.readyState === 1)
          .map(([, agent]) => agent.origin),
      ),
    ];
    const body = req.body ?? {};
    if (body.enabled === false) reset();
    else if (body.enabled === true) {
      if (!available) {
        res.status(403).json({ message: "CORS Proxy is disabled for this server." });
        return;
      }
      if (enabled()) {
        res.status(409).json({ message: "Disable the current proxy session before changing origins." });
        return;
      }
      try {
        const source = typeof body.appOrigin === "string" && normalizeExactHttpOrigin(body.appOrigin);
        if (
          !source ||
          !isAppOrigin(source) ||
          !Array.isArray(body.origins) ||
          !body.origins.length ||
          body.origins.length > 20
        )
          throw Error();
        const approved = body.origins.map(apiOrigin);
        if (!connectedOrigins.includes(source)) {
          res.status(409).json({ message: "Connect the Runtime Agent in the selected local app first." });
          return;
        }
        reset();
        origins = approved;
        appOrigin = source;
        expiresAt = Math.min(Date.now() + lifetime, security.expiresAtMs);
        timer = setTimeout(reset, expiresAt - Date.now()).unref();
        agents.forEach((_, socket) => publish(socket));
      } catch {
        res.status(400).json({
          message:
            "Use a separate loopback app origin and 1–20 public HTTPS API origins without paths or custom ports.",
        });
        return;
      }
    }
    res.json({ available, enabled: enabled(), appOrigin, origins, expiresAt, connectedOrigins });
  };

  // Mounted before global CORS and JSON parsing. Only this route handles raw bytes.
  const forward: RequestHandler = async (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      Vary: "Origin",
    });
    if (!enabled() || !validHost(req) || req.headers.origin !== appOrigin) {
      res.sendStatus(403);
      return;
    }
    res.set({
      "Access-Control-Allow-Origin": appOrigin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Expose-Headers": [...responseHeaders, "x-ct-error"].join(", "),
    });
    const fail = (status: number, message: string) => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.set("x-ct-error", message).status(status).json({ message });
    };
    if (req.method === "OPTIONS" && req.get("access-control-request-method")) {
      res.set({
        "Access-Control-Allow-Methods": methods.join(", "),
        "Access-Control-Allow-Headers": [...controls, ...requestHeaders].join(", "),
      });
      res.status(204).end();
      return;
    }
    const token = req.get("x-ct-session");
    if (
      !token ||
      !Array.from(agents.values()).some((agent) => agent.token === token && agent.origin === appOrigin)
    ) {
      return fail(403, "Invalid or expired proxy session");
    }
    let url: URL;
    try {
      url = new URL(decodeURIComponent(req.get("x-ct-target") || ""));
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        !origins.includes(url.origin) ||
        !methods.includes(req.method) ||
        req.headers["content-encoding"]
      )
        throw Error();
      url.hash = "";
    } catch {
      return fail(403, "Destination or request denied");
    }
    if (active.size >= 16) return fail(429, "Proxy busy");
    const controller = new AbortController();
    active.add(controller);
    const timeout = setTimeout(() => {
      fail(504, "Proxy timeout");
      controller.abort();
    }, 60000);
    const cleanup = () => {
      clearTimeout(timeout);
      active.delete(controller);
      controller.abort();
    };
    res.once("close", cleanup);
    controller.signal.addEventListener("abort", () => fail(503, "Proxy session ended"), { once: true });
    try {
      const addresses = await lookup(url.hostname, { all: true });
      if (controller.signal.aborted) return;
      if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
        return fail(403, "Blocked destination address");
      const pinned = addresses.find((a) => a.family === 4) ?? addresses[0];
      const headers: Record<string, string> = { "accept-encoding": "identity" };
      for (const name of [...requestHeaders, "content-length"]) {
        const value = req.get(name);
        if (value !== undefined) headers[name] = value;
      }
      const upstream = https.request(
        url,
        {
          method: req.method,
          headers,
          agent: false,
          signal: controller.signal,
          rejectUnauthorized: true,
          family: pinned.family,
          lookup: (_, __, done) => done(null, pinned.address, pinned.family),
        },
        (response) => {
          const status = response.statusCode ?? 502;
          if (status >= 300 && status < 400 && status !== 304) {
            response.destroy();
            return fail(502, "Upstream redirect blocked");
          }
          response.on("error", () => fail(502, "Upstream stream failed"));
          for (const name of responseHeaders) {
            const value = response.headers[name];
            if (value !== undefined) res.setHeader(name, value);
          }
          res.status(status);
          response.pipe(res);
        },
      );
      upstream.on("error", () => fail(502, "Upstream connection or TLS failure"));
      req.pipe(upstream);
    } catch {
      fail(502, "Upstream DNS or connection failure");
    }
  };
  return { configure, forward, connect, reset };
}
