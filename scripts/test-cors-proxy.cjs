// Run after building agent and server. Requires Playwright, Chrome and OpenSSL.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns/promises");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const express = require("express");
const { chromium } = require("playwright");
const { build } = require("esbuild");
const { WebSocket } = require("ws");
const { installAgent, removeAgent } = require("../server/dist/utils/agent/agentInstaller");
const { createCorsProxy, corsProxyAvailable } = require("../server/dist/routes/corsProxy");
const { createUiOriginPolicy } = require("../server/dist/utils/security/uiOriginPolicy");
const { initializeLocalApiSecurity } = require("../server/dist/skills/localApiSecurity");
const { setupDebugHub } = require("../server/dist/utils/agent/debugHub");
const { dashboardSession } = require("../server/dist/routes/dashboardSession");

const api = "https://api.example.org";
const servers = [];
async function listen(server) {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ct-cors-"));
  const originalRequest = https.request,
    originalLookup = dns.lookup;
  let browser, viewer;
  try {
    const app = express(),
      server = http.createServer(app);
    const base = await listen(server);
    const port = server.address().port;
    process.env.PORT = String(port);
    const policy = createUiOriginPolicy({ port, isDevelopment: true });
    const security = initializeLocalApiSecurity({ port, writeRuntimeFile: false });
    const proxy = createCorsProxy(policy, security, "fixture", corsProxyAvailable({}, true));
    assert.equal(corsProxyAvailable({}), false);
    assert.equal(corsProxyAvailable({}, true), true);
    assert.equal(corsProxyAvailable({ NODE_ENV: "production" }, true), false);
    assert.equal(corsProxyAvailable({ CODEINTUS_CORS_PROXY: "0" }, true), false);
    assert.equal(corsProxyAvailable({ NODE_ENV: "development" }), true);
    assert.equal(corsProxyAvailable({ NODE_ENV: "development", CODEINTUS_CORS_PROXY: "1" }), true);
    const prod = corsProxyAvailable({ NODE_ENV: "production", CODEINTUS_CORS_PROXY: "1" });
    const production = createCorsProxy(policy, security, "fixture", prod);
    setupDebugHub(server, { onAgent: proxy.connect });
    app.all("/api/cors/forward", proxy.forward);
    app.use(express.json());
    app.post("/api/cors/session", proxy.configure);
    app.post("/production", production.configure);
    app.get("/api/editor/session", dashboardSession(policy, security));
    app.get("/api/project-id", (_, res) => res.json({ projectId: "fixture" }));
    app.get("/", (_, res) => res.type("html").send("<body style='height:95vh'></body>"));
    const events = [];
    viewer = new WebSocket(base.replace("http:", "ws:") + "/debug?projectId=fixture");
    viewer.on("message", (data) => events.push(JSON.parse(data)));
    await once(viewer, "open");

    const hits = [];
    async function handle(req, res) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === "/slow") return;
      if (req.url === "/broken") return req.socket.destroy();
      if (req.url === "/redirect") return res.writeHead(307, { location: "http://127.0.0.1/" }).end();
      res.writeHead(req.method === "OPTIONS" ? 403 : 201, {
        "content-type": req.headers["content-type"] || "text/plain",
        "set-cookie": "forbidden=1",
        "x-request-id": "fixture-id",
      });
      res.end(body.length ? body : "ok");
    }
    const direct = await listen(http.createServer(handle));
    await fs.writeFile(
      path.join(dir, "cert.cnf"),
      "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=DNS:api.example.org\n",
    );
    execFileSync(
      "openssl",
      [
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-x509",
        "-days",
        "1",
        "-subj",
        "/CN=api.example.org",
        "-config",
        "cert.cnf",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
      ],
      { cwd: dir, stdio: "pipe" },
    );
    const cert = await fs.readFile(path.join(dir, "cert.pem"));
    const tls = https.createServer({ cert, key: await fs.readFile(path.join(dir, "key.pem")) }, handle);
    await listen(tls);
    // Isolate DNS and final socket routing in this process. Validate the actual
    // pinned lookup, then route to the test TLS listener with its own trusted CA.
    dns.lookup = async (host, opts) => {
      if (host === "api.example.org") return [{ address: "93.184.216.34", family: 4 }];
      if (host === "mixed.example.org")
        return [
          { address: "93.184.216.34", family: 4 },
          { address: "::1", family: 6 },
        ];
      return originalLookup(host, opts);
    };
    https.request = (url, opts, callback) => {
      assert.equal(url.origin, api);
      assert.equal(opts.rejectUnauthorized, true);
      opts.lookup(url.hostname, {}, (_, address) => assert.equal(address, "93.184.216.34"));
      return originalRequest(
        url,
        { ...opts, port: tls.address().port, ca: cert, lookup: (_, __, done) => done(null, "127.0.0.1", 4) },
        callback,
      );
    };

    const project = path.join(dir, "app");
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ dependencies: { vite: "6" } }));
    await fs.writeFile(path.join(project, "index.html"), "<html><body>fixture</body></html>");
    const installed = await installAgent(project, "fixture");
    assert.ok(installed.success, JSON.stringify(installed));
    assert.ok((await installAgent(project, "fixture")).alreadyInstalled);
    const targetApp = express();
    targetApp.get("/offline", (req) => req.socket.destroy());
    targetApp.use(express.static(project));
    const source = await listen(http.createServer(targetApp));
    const config = { enabled: true, appOrigin: source, origins: [api] };
    const post = (route, body, origin = base, token = security.token) =>
      fetch(base + route, {
        method: "POST",
        headers: { origin, authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const initial = await (await post("/api/cors/session", {})).json();
    assert.equal(initial.enabled, false);
    assert.deepEqual(initial.connectedOrigins, []);
    assert.equal((await post("/api/cors/session", config)).status, 409);
    assert.equal((await post("/production", config)).status, 403);
    assert.equal((await post("/api/cors/session", config, source)).status, 403);
    assert.equal((await post("/api/cors/session", config, base, "wrong")).status, 401);
    for (const origin of [
      "https://127.0.0.1",
      "https://169.254.169.254",
      "https://10.0.0.1",
      "https://*.example.org",
      "file:///",
      "https://api.example.org/path",
    ]) {
      assert.equal((await post("/api/cors/session", { ...config, origins: [origin] })).status, 400);
    }

    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: path.resolve("client"),
        contents: `
      import {createRoot} from "react-dom/client";
      import {Provider} from "react-redux";
      import store from "./src/redux/Store";
      import {useDebugSocket} from "./src/hooks/useDebugSocket";
      import {DebugPanel} from "./src/components/home/debugPanel/DebugPanel";
      function Panel(){useDebugSocket(true);return <DebugPanel/>}
      createRoot(document.body).render(<Provider store={store}><Panel/></Provider>);
    `,
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      outdir: "out",
    });
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const ui = await browser.newPage(),
      page = await browser.newPage();
    ui.setDefaultTimeout(6000);
    for (const tab of [ui, page]) tab.on("pageerror", (e) => console.error(e.message));
    await ui.goto(base);
    await ui.addStyleTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".css")).text });
    await ui.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".js")).text });
    await ui.getByRole("button", { name: /Network/ }).click();
    const control = ui.getByRole("switch", { name: "Enable CORS Proxy" });
    await control.waitFor();
    assert.equal(await ui.getByLabel("App origin").isVisible(), false);
    await control.click();
    assert.equal(await control.getAttribute("aria-checked"), "false");
    let session;
    page.on("websocket", (ws) =>
      ws.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(payload);
        if (frame.action === "cors_proxy") session = frame.token;
      }),
    );
    await page.goto(source);
    await page.waitForFunction(() => globalThis.__tv_fetch_installed__, null, { timeout: 4000 });
    const blocked = () =>
      page.evaluate(async (direct) => {
        try {
          await fetch(direct + "/write", { method: "POST", body: "one" });
        } catch (e) {
          return e.name;
        }
      }, direct);
    assert.equal(await blocked(), "TypeError");
    await ui.getByRole("button", { name: /POST failed/ }).first().click();
    await ui.getByText(/Possible CORS/).waitFor();
    assert.equal(
      await page.evaluate(async (direct) => {
        try {
          await fetch(direct + "/preflight", { method: "PUT", headers: { "x-test": "1" } });
        } catch (e) {
          return e.name;
        }
      }, direct),
      "TypeError",
    );
    assert.deepEqual(
      hits.map((h) => h.method),
      ["POST", "OPTIONS"],
    );
    await ui.waitForFunction(
      (origin) => document.querySelector("section[aria-label='CORS Proxy'] select")?.value === origin,
      source,
    );
    assert.equal(session, undefined);
    await ui.getByLabel(/Allowed API origins/).fill("https://127.0.0.1");
    await ui.getByRole("button", { name: "Enable CORS Proxy" }).click();
    await ui.getByRole("alert").filter({ hasText: "public HTTPS" }).waitFor();
    assert.equal(session, undefined);
    await ui.getByLabel(/Allowed API origins/).fill(api + "\nhttps://mixed.example.org");
    const waitFor = async (fn) => {
      for (let i = 0; i < 100; i++) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.fail("Timed out waiting for " + fn);
    };
    await ui.getByRole("button", { name: "Enable CORS Proxy" }).click();
    await waitFor(() => session);
    const oldSession = session;
    assert.equal(
      await page.evaluate(async () => {
        try {
          await fetch("/offline");
        } catch (e) {
          return e.name;
        }
      }),
      "TypeError",
    );
    await waitFor(() =>
      events.some((e) => e.url === "/offline" && e.state === "error" && !e.cors && !e.proxied),
    );
    assert.equal(
      await page.evaluate(() => {
        try {
          new XMLHttpRequest().send();
        } catch (e) {
          return e.name;
        }
      }),
      "InvalidStateError",
    );
    await waitFor(() => events.some((e) => e.error?.name === "InvalidStateError" && e.state === "error"));
    const forward = (target, token = session, origin = source) =>
      fetch(base + "/api/cors/forward", {
        headers: { origin, "x-ct-target": encodeURIComponent(target), "x-ct-session": token },
      });
    assert.equal((await forward("https://evil.example.org")).status, 403);
    assert.equal((await forward(api, "invalid")).status, 403);
    assert.equal((await forward(api, session, base)).status, 403);
    assert.equal((await forward("https://mixed.example.org")).status, 403);
    assert.equal((await forward("https://user:pass@api.example.org")).status, 403);
    const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
    for (const method of methods) {
      const result = await page.evaluate(
        async ({ api, method }) => {
          document.cookie = "local=secret";
          const r = await fetch(
            new Request(api + "/echo?a=1&a=2%20b", {
              method,
              credentials: "include",
              headers: { authorization: "Bearer fixture-secret", "content-type": "application/json" },
              body: ["GET", "HEAD"].includes(method) ? undefined : '{"n":1}',
            }),
          );
          return [r.status, r.headers.get("x-request-id"), await r.text()];
        },
        { api, method },
      );
      assert.deepEqual(result, [
        201,
        "fixture-id",
        method === "HEAD" ? "" : method === "GET" ? "ok" : '{"n":1}',
      ]);
      const hit = hits.at(-1);
      assert.equal(hit.url, "/echo?a=1&a=2%20b");
      assert.equal(hit.headers.authorization, "Bearer fixture-secret");
      assert.equal(hit.headers.cookie, undefined);
      assert.equal(hit.headers["x-ct-session"], undefined);
    }
    assert.deepEqual(
      hits.slice(2).map((h) => h.method),
      methods,
    );
    assert.equal(
      await page.evaluate(async (api) => (await fetch(api + "/manual", { method: "OPTIONS" })).status, api),
      403,
    );
    assert.equal(hits.at(-1).method, "OPTIONS");
    assert.equal(hits.filter((h) => h.url === "/manual").length, 1);
    const xhr = (url, timeout = 0) =>
      page.evaluate(
        ({ url, timeout }) =>
          new Promise((resolve) => {
            const req = new XMLHttpRequest();
            req.open("POST", url);
            req.timeout = timeout;
            req.withCredentials = true;
            for (const type of ["load", "timeout", "error"])
              req.addEventListener(type, () => resolve([type, req.status]));
            const form = new FormData();
            form.append("note", "hello");
            req.send(form);
          }),
        { url, timeout },
      );
    assert.deepEqual(await xhr(api + "/form"), ["load", 201]);
    assert.match(hits.at(-1).body.toString(), /hello/);
    assert.match(hits.at(-1).headers["content-type"], /multipart.*boundary=/);
    assert.equal(hits.at(-1).headers.cookie, undefined);
    assert.equal(await page.evaluate(() => document.cookie.includes("forbidden")), false);
    assert.deepEqual(
      await page.evaluate(
        async (api) => [
          ...new Uint8Array(
            await (
              await fetch(api + "/binary", {
                method: "POST",
                body: new Uint8Array([0, 255, 17]),
              })
            ).arrayBuffer(),
          ),
        ],
        api,
      ),
      [0, 255, 17],
    );
    assert.deepEqual(await xhr(direct + "/xhr"), ["error", 0]);
    assert.deepEqual(await xhr(api + "/slow", 150), ["timeout", 0]);
    assert.equal(
      await page.evaluate(async (api) => {
        const c = new AbortController();
        setTimeout(() => c.abort(), 100);
        try {
          await fetch(api + "/slow", { signal: c.signal });
        } catch (e) {
          return e.name;
        }
      }, api),
      "AbortError",
    );
    for (const path of ["/broken", "/redirect"]) {
      assert.deepEqual(await xhr(api + path), ["load", 502]);
      assert.equal(hits.filter((h) => h.url === path).length, 1);
    }
    await waitFor(() => events.some((e) => e.proxyError === "Upstream redirect blocked"));
    const terminal = events.filter((e) => e.type === "network" && e.state === "error");
    assert.ok(
      terminal.some((e) => e.url.endsWith("/preflight") && e.cors === "suspected" && e.duration >= 0),
    );
    assert.ok(terminal.some((e) => e.url.endsWith("/xhr") && e.error.name === "NetworkError"));
    assert.ok(terminal.some((e) => e.transportState === "aborted" && !e.cors));
    assert.ok(terminal.some((e) => e.error?.name === "TimeoutError" && !e.cors));
    assert.ok(!JSON.stringify(events).includes("fixture-secret"));
    assert.ok(!JSON.stringify(events).includes(oldSession));
    await ui.getByText("Proxy", { exact: true }).first().waitFor();
    const pending = page.evaluate(async (api) => {
      const r = await fetch(api + "/slow", { method: "POST", body: "no replay" });
      return [r.status, r.headers.get("x-ct-error")];
    }, api);
    await waitFor(() => hits.some((h) => h.body.toString() === "no replay"));
    await ui.getByRole("switch", { name: "Disable CORS Proxy" }).click();
    assert.deepEqual(await pending, [503, "Proxy session ended"]);
    assert.equal(hits.filter((h) => h.body.toString() === "no replay").length, 1);
    await waitFor(() => !session);
    assert.equal((await forward(api, oldSession)).status, 403);
    assert.equal(await blocked(), "TypeError");
    assert.equal(hits.filter((h) => h.url === "/write").length, 2);
    await page.route(api + "/direct", (route) => route.abort());
    const directReq = page.waitForRequest(api + "/direct", { timeout: 3000 });
    await page.evaluate((api) => fetch(api + "/direct").catch(() => null), api);
    assert.equal((await directReq).headers()["x-ct-session"], undefined);
    // Confirm again without reloading either page. Revoked tokens stay invalid.
    await control.click();
    await ui.getByRole("button", { name: "Enable CORS Proxy" }).click();
    await waitFor(() => session && session !== oldSession);
    assert.equal((await forward(api, oldSession)).status, 403);
    assert.equal((await forward(api)).status, 201);
    await ui.getByRole("switch", { name: "Disable CORS Proxy" }).click();
    await waitFor(() => !session);

    // Shorten the session via the existing dashboard credential lifetime cap.
    const expiry = security.expiresAtMs;
    security.expiresAtMs = Date.now() + 500;
    const capped = await (await post("/api/cors/session", config)).json();
    assert.equal(capped.expiresAt, security.expiresAtMs);
    security.expiresAtMs = expiry;
    await waitFor(() => session);
    const expired = session;
    await waitFor(() => !session);
    assert.equal((await forward(api, expired)).status, 403);
    assert.equal((await (await post("/api/cors/session", {})).json()).enabled, false);
    assert.ok((await removeAgent(project)).success);
    assert.doesNotMatch(await fs.readFile(path.join(project, "index.html"), "utf8"), /codeIntusAgent/);
    console.log(
      "PASS: Chromium",
      browser.version(),
      "CORS failures, real dashboard, sessions, forwarding, cancellation, redaction and cleanup",
    );
  } finally {
    await browser?.close();
    viewer?.terminate();
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    dns.lookup = originalLookup;
    https.request = originalRequest;
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
