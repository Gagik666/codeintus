import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { installAgent, removeAgent } = require("../server/dist/utils/agent/agentInstaller");
const axios = require("../client/node_modules/axios").default;
const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeintus-server-test-"));
const server = http.createServer((req, res) => {
  res.writeHead(403, { "content-type": "text/plain" });
  res.end("example");
});
const hub = new (require("ws").WebSocketServer)({server});
const events = [];
hub.on("connection", socket => socket.on("message", frame => events.push(JSON.parse(frame))));
let stop;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.PORT = String(server.address().port);
  process.env.NODE_ENV = "development";
  const origin = "http://127.0.0.1:" + process.env.PORT;
  await fs.writeFile(path.join(root, "package.json"), JSON.stringify({type:"module",dependencies:{next:"15.3.0"}}));
  const hook = path.join(root, "instrumentation.js");
  const source = "export async function register() { return 42; }\n";
  await fs.writeFile(hook, source);
  const install = await installAgent(root, "test");
  assert.ok(install.success, install.error);
  async function snapshot() {
    const files = await fs.readdir(root, { recursive: true });
    return Promise.all(files.sort().map(async file => {
      const dest = path.join(root, file);
      const stat = await fs.stat(dest, { bigint: true });
      return [file, stat.mtimeNs, stat.isFile() && await fs.readFile(dest)];
    }));
  }
  const first = await snapshot();
  assert.ok((await installAgent(root, "test")).alreadyInstalled);
  assert.deepEqual(await snapshot(), first);
  const { startServerInspector } = await import(pathToFileURL(path.join(root, "codeIntusAgent/server.cjs")));
  const connected = once(hub, "connection");
  process.env.NODE_ENV = "production";
  delete process.env.CODEINTUS_SERVER_DEBUG;
  assert.equal(startServerInspector(),undefined);
  process.env.CODEINTUS_SERVER_DEBUG = "1";
  const originalDebug = console.debug;
  stop = startServerInspector();
  startServerInspector();
  await connected;
  console.debug("server-debug-probe", {value: 123});
  assert.equal(await (await fetch(origin + "/fetch")).text(), "example");
  await axios.get(origin + "/axios", {validateStatus: () => true, headers:{authorization:"private-test-value"}});
  await new Promise((resolve, reject) => http.get(origin + "/native", res => res.resume().on("end",resolve)).on("error",reject));
  // Send TLS to the plaintext fixture to exercise a genuine HTTPS transport error.
  await new Promise(resolve => https.get(origin.replace("http:", "https:") + "/tls").once("error",resolve));
  let undici;
  try { undici = require("undici"); } catch { /* optional standalone client */ }
  if (undici) {
    const res = await undici.request(origin + "/undici");
    assert.equal(await res.body.text(), "example");
  }
  const expected = undici ? 5 : 4;
  for (let i = 0; i < 50 && events.filter(e => e.state === "error").length < expected; i++)
    await new Promise(resolve => setTimeout(resolve, 20));
  const terminal = events.filter(e => e.state === "error");
  assert.equal(terminal.length, expected);
  assert.equal(terminal.find(e => e.transport === "https")?.transportState, "error");
  for (const route of ["fetch","axios","native", ...(undici ? ["undici"] : [])]) {
    const event = terminal.find(e => e.url === origin + "/" + route);
    assert.equal(event?.status,403);
    assert.equal(event.runtime,"server");
    if (route === "fetch") assert.equal(event.responseBody,"example");
    assert.equal(events.filter(e => e.id === event.id && e.state === "pending").length,1);
  }
  assert.ok(!JSON.stringify(events).includes("private-test-value"));
  const debug = events.filter(e => e.args?.[0] === "server-debug-probe");
  assert.equal(debug.length, 1);
  assert.equal(debug[0].runtime, "server");
  assert.equal(debug[0].level, "debug");
  stop();
  stop = undefined;
  assert.equal(console.debug, originalDebug);
  assert.ok((await removeAgent(root)).success);
  assert.ok((await removeAgent(root)).success);
  assert.equal(await fs.readFile(hook,"utf8"),source);
  assert.deepEqual((await fs.readdir(root)).sort(), ["instrumentation.js","package.json"]);
  const emptyRegister = "// startup\nexport function register() {}\n";
  await fs.writeFile(hook, emptyRegister);
  assert.ok((await installAgent(root, "test")).success);
  const withRegister = await snapshot();
  assert.ok((await installAgent(root, "test")).alreadyInstalled);
  assert.deepEqual(await snapshot(), withRegister);
  assert.ok((await removeAgent(root)).success);
  assert.ok((await removeAgent(root)).success);
  assert.deepEqual(await fs.readFile(hook), Buffer.from(emptyRegister));
  const client = path.join(root, "instrumentation-client.js");
  const original = "\uFEFF// document\r\n  export const keep = 1;  ";
  await fs.writeFile(client, original);
  await fs.writeFile(hook, original);
  assert.ok((await installAgent(root, "first")).success);
  const shared = path.join(root, "codeIntusAgent/shared.js");
  const edited = (await fs.readFile(shared, "utf8")) + "// user change";
  await fs.writeFile(shared, edited);
  await fs.appendFile(client, "\r\n// additional");
  assert.ok((await installAgent(root, "second")).success);
  assert.match(await fs.readFile(install.agentFile, "utf8"), /"second"/);
  assert.equal(await fs.readFile(shared, "utf8"), edited);
  assert.ok((await removeAgent(root)).success);
  assert.equal(await fs.readFile(client, "utf8"), original + "\r\n// additional");
  assert.equal(await fs.readFile(hook, "utf8"), original);
  assert.equal(await fs.readFile(shared, "utf8"), edited);
  await fs.unlink(shared);
  await fs.rmdir(path.dirname(shared));
  await fs.unlink(client);
  await fs.unlink(hook);
  assert.ok((await installAgent(root, "test")).success);
  await fs.appendFile(hook, "export const keep = true;\n");
  assert.ok((await removeAgent(root)).success);
  assert.equal(await fs.readFile(hook,"utf8"), "export const keep = true;\n");
  await fs.unlink(hook);
  for (const [dep, name, source] of [
    ["react-native", "index.js", '\uFEFFimport { AppRegistry } from "react-native";\r\nAppRegistry.registerComponent("App", () => null);'],
    ["vite", "index.html", '<html><body>content</BODY></html>'],
  ]) {
    await fs.writeFile(path.join(root, "package.json"), JSON.stringify({dependencies:{[dep]:"1"}}));
    const entry = path.join(root, name);
    await fs.writeFile(entry, source);
    const res = await installAgent(root, "one");
    assert.ok(res.success, res.error);
    const initial = await snapshot();
    assert.ok((await installAgent(root, "one")).alreadyInstalled);
    assert.deepEqual(await snapshot(), initial);
    assert.ok((await installAgent(root, "two")).success);
    assert.match(await fs.readFile(res.agentFile, "utf8"), /"two"/);
    assert.ok((await removeAgent(root)).success);
    assert.ok((await removeAgent(root)).success);
    assert.equal(await fs.readFile(entry, "utf8"), source);
    assert.deepEqual((await fs.readdir(root)).sort(), [name, "package.json"]);
    await fs.unlink(entry);
  }
  console.log("Next installation round trip, fetch, Axios and native HTTP passed");
} finally {
  stop?.();
  hub.clients.forEach(socket => socket.terminate());
  hub.close();
  server.close();
  await fs.rm(root,{recursive:true,force:true});
}
