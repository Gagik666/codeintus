// Run after npm run build with Playwright, Chrome and openssl available.
// NEXT_TEST_MODULES may point to an isolated node_modules with Next 15.3+,
// React and a Node-compatible undici. Pass --turbopack to switch bundlers.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ct-network-"));
const write = (file, text) => fs.writeFile(path.join(dir, file), text);
const hits = [];
function respond(req, res) {
  hits.push(req.url);
  req.resume();
  if (req.url === "/broken") return req.socket.destroy();
  res.writeHead(req.url === "/failure" ? 409 : 200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, password: "private-response" }));
}
const api = http.createServer(respond);
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
let next, dashboard, browser, tls;
async function launch(args, cwd, env, ready) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.logs = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (child.logs += data));
  for (let i = 0; i < 300 && child.exitCode === null; i++) {
    if (ready.test(child.logs)) return child;
    await delay(100);
  }
  child.kill();
  throw Error(child.logs);
}
async function stop(child) {
  if (child && child.exitCode === null && !child.signalCode) {
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
}
try {
  const origin = "http://127.0.0.1:" + (await listen(api));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-keyout",
      "key",
      "-out",
      "cert",
      "-days",
      "1",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  tls = https.createServer(
    { key: await fs.readFile(path.join(dir, "key")), cert: await fs.readFile(path.join(dir, "cert")) },
    respond,
  );
  const secure = "https://127.0.0.1:" + (await listen(tls));
  const modules =
    process.env.NEXT_TEST_MODULES || path.dirname(path.dirname(require.resolve("next/package.json")));
  const version = require(path.join(modules, "next/package.json")).version;
  const modern = parseInt(version, 10) >= 16;
  console.log("Next", version, "Node", process.version);
  const turbo = process.argv.includes("--turbopack");
  await fs.mkdir(path.join(dir, "node_modules"));
  for (const name of [
    "next",
    "react",
    "react-dom",
    "scheduler",
    "@next",
    "@swc/helpers",
    "styled-jsx",
    ...(modern ? ["baseline-browser-mapping"] : []),
    "caniuse-lite",
    "postcss",
    "nanoid",
    "picocolors",
    "source-map-js",
    "tslib",
    "client-only",
    "undici",
  ]) {
    await fs.cp(path.join(modules, name), path.join(dir, "node_modules", name), {
      recursive: true,
      mode: fs.constants.COPYFILE_FICLONE,
    });
  }
  // Turbopack cannot follow a symlink outside its project root.
  require("esbuild").buildSync({
    entryPoints: ["client/node_modules/axios/dist/node/axios.cjs"],
    bundle: true,
    platform: "node",
    outfile: path.join(dir, "node_modules/axios/index.js"),
  });
  await write("node_modules/axios/package.json", '{"name":"axios","version":"1.0.0","main":"index.js"}');
  await write("package.json", JSON.stringify({ dependencies: { next: version } }));
  await write(
    "next.config.mjs",
    "export default " +
      JSON.stringify({
        ...(modern ? { experimental: { agentUpgrade: false } } : {}),
        serverExternalPackages: ["axios", "undici"],
      }),
  );
  await fs.mkdir(path.join(dir, "app/check"), { recursive: true });
  await fs.mkdir(path.join(dir, "pages"));
  const hook =
    'export async function register(){if(process.env.NEXT_RUNTIME==="nodejs") await fetch("' +
    origin +
    '/startup")}\n';
  await write("instrumentation.js", hook);
  await write(
    "app/layout.js",
    "export default function Layout({children}){return <html><body>{children}</body></html>}",
  );
  await write(
    "app/page.js",
    `export const dynamic="force-dynamic";
    export default async function Page(){console.debug("probe-rsc");
      await Promise.all([fetch("${origin}/rsc"),fetch("${origin}/rsc")]);
      async function action(){"use server";console.info("probe-action");await fetch("${origin}/action",{method:"POST"})}
      return <form action={action}><button>Submit probe</button></form>
    }`,
  );
  await write(
    "pages/ssr.js",
    `export async function getServerSideProps(){console.log("probe-ssr");await fetch("${origin}/ssr");return {props:{}}}
    export default function Page(){return <p>SSR</p>}`,
  );
  await write(
    "app/util.js",
    `export async function probe(){await fetch("${origin}/utility",{method:"POST",
    headers:{"content-type":"application/json",authorization:"private-auth"},body:JSON.stringify({label:"demo",password:"private-body"})})}`,
  );
  await write(
    "app/check/route.js",
    `import http from "node:http";
    import https from "node:https";
    import axios from "axios";
    import {request} from "undici";
    import {probe} from "../util";
    function get(mod,url){return new Promise((resolve,reject)=>mod.get(url,{rejectUnauthorized:false},r=>r.resume().on("end",resolve)).on("error",reject))}
    export async function GET(){console.warn("probe-route");
      await Promise.all([probe(),axios.create().post("${origin}/axios",{label:"demo"}),
        request("${origin}/undici").then(r=>r.body.text()),get(http,"${origin}/http"),get(https,"${secure}/https"),
        fetch("${origin}/failure"),fetch("${origin}/broken").catch(()=>{})]);
      return new Response("done")
    }`,
  );
  const reserve = http.createServer();
  const port = await listen(reserve);
  await new Promise((resolve) => reserve.close(resolve));
  const base = "http://127.0.0.1:" + port;
  const boot = () =>
    launch(
      ["server/dist/index.js"],
      process.env.CODEINTUS_TEST_ROOT || process.cwd(),
      { PORT: String(port), WORKING_DIR: dir },
      /ready on/,
    );
  dashboard = await boot();
  const id = async () => (await (await fetch(base + "/api/project-id")).json()).projectId;
  const installed = await id();
  browser = await require("playwright").chromium.launch({ channel: "chrome" });
  async function manage(method) {
    const page = await browser.newPage();
    await page.goto(base);
    const result = await page.evaluate(async (verb) => {
      const session = await fetch("/api/editor/session", { headers: { "X-CodeIntus-Client": "web-ui" } });
      const { token } = await session.json();
      const endpoint = verb === "POST" ? "install" : "uninstall";
      const response = await fetch("/api/agent/" + endpoint, {
        method: verb,
        headers: { Authorization: "Bearer " + token },
      });
      return response.json();
    }, method);
    await page.close();
    assert.ok(result.success, JSON.stringify(result));
  }
  await manage("POST");
  await manage("DELETE");
  assert.equal(await fs.readFile(path.join(dir, "instrumentation.js"), "utf8"), hook);
  await manage("POST");
  await stop(dashboard);
  dashboard = await boot();
  assert.equal(await id(), installed, "Dashboard restart changed the managed project ID");
  next = await launch(
    [
      "node_modules/next/dist/bin/next",
      "dev",
      ...(turbo ? ["--turbopack"] : modern ? ["--webpack"] : []),
      "-H",
      "127.0.0.1",
      "-p",
      "0",
    ],
    dir,
    { NEXT_TELEMETRY_DISABLED: "1" },
    /Ready/,
  );
  const url = next.logs.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  assert.equal((await fetch(url + "/ssr")).status, 200);
  await delay(300); // Startup and SSR finish before the viewer connects.
  const ui = await browser.newPage();
  const records = [];
  ui.on("websocket", (ws) => {
    if (ws.url().includes("/debug?"))
      ws.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(payload);
        records.push(...(frame.events ?? [frame]));
      });
  });
  await ui.goto(base);
  await ui.getByTestId("left-menu-debug").click();

  await ui.getByTestId("debug-tab-network").click();

  const filter = ui.getByRole("combobox", { name: "Runtime" });
  await filter.selectOption("server", { timeout: 5000 });
  await ui.getByTestId("debug-tab-console").click();
  await ui.getByText("probe-ssr", { exact: true }).first().waitFor({ timeout: 5000 });
  const app = await browser.newPage();
  assert.equal((await app.goto(url)).status(), 200);
  await ui.getByLabel("Connected application").waitFor({ timeout: 5000 });
  for (const name of ["Next.js client", "Next.js server"]) {
    await ui.locator("option").filter({ hasText: name }).first().waitFor({ state: "attached", timeout: 5000 });
  }
  await ui.getByTestId("debug-tab-seo").waitFor();
  await app.getByText("Submit probe").click();
  for (const route of ["/ssr", "/check"]) assert.equal((await fetch(url + route)).status, 200);
  const utility = await fs.readFile(path.join(dir, "app/util.js"), "utf8");
  await write("app/util.js", utility.replace("/utility", "/after-hmr"));
  await delay(1200);
  assert.equal((await fetch(url + "/check")).status, 200);
  await app.evaluate(() => {
    console.debug("probe-client");
    console.warn("probe-mirror");
    return fetch("/client-probe");
  });
  await delay(1000);
  for (const mode of ["server", "client", "all"]) {
    await filter.selectOption(mode);
    for (const [name, source] of [["probe-route", "server"], ["probe-client", "client"]]) {
      await ui.getByText(name, { exact: true }).first().waitFor({
        state: mode === "all" || mode === source ? "visible" : "hidden", timeout: 3000,
      });
    }
  }
  await ui.getByTestId("debug-tab-network").click();
  assert.equal(await filter.inputValue(), "server");
  const terminal = records.filter((e) => e.type === "network" && e.state !== "pending");
  console.log(hits.length, "controlled requests", hits);

  for (const route of new Set(hits)) {
    const events = terminal.filter((e) => e.runtime === "server" && e.url.endsWith(route));
    assert.equal(events.length, hits.filter((h) => h === route).length, route);
    assert.ok(events.every((e) => e.duration >= 0));
    assert.equal(new Set(events.map((e) => e.id)).size, events.length);
  }
  for (const route of [
    "startup",
    "after-hmr",
    "action",
    "rsc",
    "ssr",
    "http",
    "https",
    "axios",
    "utility",
    "undici",
    "failure",
    "broken",
  ])
    assert.ok(hits.includes("/" + route), route);
  const get = (route) => terminal.find((e) => e.url.endsWith("/" + route));
  assert.equal(get("failure").status, 409);
  assert.equal(get("broken").transportState, "error");
  assert.equal(get("utility").method, "POST");
  assert.equal(get("utility").requestHeaders.authorization, "[REDACTED]");
  for (const route of ["http", "https", "axios", "undici", "utility"]) {
    assert.match(get(route).responseBody, /ok/, route);
    assert.match(get(route).responseHeaders["content-type"], /json/);
  }
  if (Number(process.versions.node.split(".")[0]) >= 22) assert.match(get("axios").requestBody, /demo/);
  assert.match(get("utility").requestBody, /demo/);

  assert.doesNotMatch(JSON.stringify(records), /private-(body|auth|response)/);
  assert.equal(get("client-probe").runtime, "client");
  for (const mode of ["server", "client", "all"]) {
    await filter.selectOption(mode);
    for (const [name, source] of [
      ["/after-hmr", "server"],
      ["/client-probe", "client"],
    ])
      await ui
        .getByText(name, { exact: false })
        .first()
        .waitFor({ state: mode === "all" || mode === source ? "visible" : "hidden", timeout: 3000 });
  }
  const logs = records.filter(e => e.type === "console");
  for (const [name, count] of [["probe-ssr", 2], ["probe-action", 1], ["probe-route", 2], ["probe-client", 1]]) {
    const matching = logs.filter(e => e.args.includes(name));
    assert.equal(matching.length, count, name);
    assert.ok(matching.every(e => e.runtime === (name === "probe-client" ? "client" : "server")));
  }
  assert.deepEqual(logs.filter(e => JSON.stringify(e.args).includes("probe-mirror")).map(e => e.runtime), ["client"]);
  const rsc = logs.filter(e => JSON.stringify(e.args).includes("probe-rsc"));
  assert.ok(rsc.length && rsc.every(e => e.runtime === "server"), JSON.stringify(rsc));
  assert.doesNotMatch(next.logs, /Can't resolve <dynamic>|Critical dependency/);
  const connections = ui.getByLabel("Connected application");
  const serverId = await connections.locator("option").filter({hasText:"Next.js server"}).first().getAttribute("value");
  assert.ok(serverId);
  await connections.selectOption(serverId);
  await ui.getByTestId("debug-tab-seo").click();
  await ui.getByRole("heading", {name:"SEO audit"}).waitFor({timeout: 5000});
  await connections.selectOption("");
  await ui.getByTestId("debug-tab-console").click();
  await stop(next);
  await manage("DELETE");
  assert.equal(await fs.readFile(path.join(dir, "instrumentation.js"), "utf8"), hook);
  console.log("Next network dashboard passed");
} catch (error) {
  console.error(next?.logs.slice(-1600), dashboard?.logs.slice(-300));
  throw error;
} finally {
  await browser?.close();
  await stop(next);
  await stop(dashboard);
  api.close();
  tls?.close();
  await fs.rm(dir, { recursive: true, force: true });
}
