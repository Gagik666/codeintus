// Optional framework smoke test. Pass --turbopack for an isolated Next 16 installation.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { installAgent, removeAgent } = require("../server/dist/utils/agent/agentInstaller");
const fixture = await fs.mkdtemp(path.join(os.tmpdir(),"ct-next-inspector-"));
const express=require("express");
const dashboard=express();
const sink = http.createServer(dashboard);
const getImage=require("../server/dist/utils/agent/debugHub").setupDebugHub(sink);
const {WebSocket} = require("ws");
const events = [];
let child, browser, viewer, lateViewer;
try {
  sink.listen(0,"127.0.0.1");
  await once(sink,"listening");
  process.env.PORT = String(sink.address().port);
  const port=sink.address().port;
  const security=require("../server/dist/skills/localApiSecurity").initializeLocalApiSecurity({port,writeRuntimeFile:false});
  const policy=require("../server/dist/utils/security/uiOriginPolicy").createUiOriginPolicy({port});
  dashboard.use(express.json());
  dashboard.post("/api/social",require("../server/dist/routes/social").socialRoute(policy,security,
    (id,url,signal)=>getImage("next-test",id,url,signal)));
  dashboard.get("/",(_req,res)=>res.type("html").send("<body style='background:#171819'></body>"));
  dashboard.get("/server-smoke",(_req,res)=>res.send("ok"));
  const debugUrl = "ws://127.0.0.1:" + process.env.PORT + "/debug?projectId=next-test";
  viewer = new WebSocket(debugUrl);
  viewer.on("message",frame=>events.push(JSON.parse(frame)));
  await once(viewer,"open");
  const turbo = process.argv.includes("--turbopack");
  const modules = path.dirname(path.dirname(require.resolve("next/package.json")));
  if (turbo) {
    // Turbopack cannot follow the fixture's external node_modules symlink.
    // Copy only the framework runtime, excluding unrelated optional packages.
    for (const name of ["next","react","react-dom","scheduler","@next","@swc/helpers","styled-jsx",
      "baseline-browser-mapping","caniuse-lite","postcss","nanoid","picocolors","source-map-js","tslib","client-only"]) {
      await fs.cp(path.join(modules,name),path.join(fixture,"node_modules",name),
        {recursive:true,mode:fs.constants.COPYFILE_FICLONE});
    }
    for (const name of ["axios","socket.io-client"])
      assert.throws(()=>createRequire(path.join(fixture,"index.js")).resolve(name),{code:"MODULE_NOT_FOUND"});
  } else await fs.symlink(modules,path.join(fixture,"node_modules"));
  await fs.writeFile(path.join(fixture,"package.json"),JSON.stringify({dependencies:{next:require("next/package.json").version}}));
  await fs.mkdir(path.join(fixture,"app"));
  await fs.writeFile(path.join(fixture,"next.config.mjs"), "export default { experimental: { agentUpgrade: false } }");
  await fs.writeFile(path.join(fixture,"app/layout.js"),"export default function Layout({children}) {return <html><body>{children}</body></html>}");
  const probe = path.join(fixture,"app/probe.js");
  const clientCode = `"use client";
    import { attachAxios } from "../codeIntusAgent";
    export default function Probe() {
      return <button onClick={() => attachAxios(window.axios)}>Register Axios</button>;
    }`;
  await fs.writeFile(probe,clientCode);
  await fs.writeFile(path.join(fixture,"app/page.js"),`import Probe from "./probe";
    export const dynamic="force-dynamic";
    export async function generateMetadata(){ await new Promise(r=>setTimeout(r,150));return {title:"Streamed fixture title"}; }
    export default async function Page(){const r=await fetch("http://127.0.0.1:${process.env.PORT}/server-smoke");return <main>{await r.text()}<Probe/></main>}`);
  await fs.mkdir(path.join(fixture,"app","card"));
  await fs.writeFile(path.join(fixture,"app/card/route.js"),`import {ImageResponse} from 'next/og';
    export function GET(request) {
      if(!new URL(request.url).searchParams.has("v")) return new Response(null,{status:400});
      return new ImageResponse(<div style={{backgroundColor:"#e22235",width:"100%",height:"100%"}}/>,{width:320,height:160});
    }`);
  await fs.mkdir(path.join(fixture,"app","redirect"));
  await fs.writeFile(path.join(fixture,"app/redirect/route.js"),`export function GET(request){return new Response(null,{status:302,headers:{location:"/card?v=2"}})}`);
  await fs.mkdir(path.join(fixture,"public"));
  await fs.writeFile(path.join(fixture,"public","test.png"),Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=","base64"));
  const hook = path.join(fixture,"instrumentation-client.js");
  const userCode = "globalThis.userHook = !!globalThis.__tv_fetch_installed__;\n";
  await fs.writeFile(hook,userCode);
  const install = await installAgent(fixture,"next-test");
  assert.ok(install.success,install.error);
  assert.ok((await installAgent(fixture,"next-test")).alreadyInstalled);
  assert.doesNotMatch(await fs.readFile(install.agentFile,"utf8"),/optionalRequire|\breq\(name\)/);
  const cli = path.join(fixture,"node_modules/next/dist/bin/next");
  child = spawn(process.execPath,[cli,"dev",turbo?"--turbopack":"--webpack","--hostname","127.0.0.1","--port","0"],{
    cwd:fixture,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"]
  });
  let output = "";
  child.stdout.on("data",chunk => output += chunk);
  child.stderr.on("data",chunk => output += chunk);
  for(let i=0;i<200 && !output.includes("Ready") && child.exitCode===null;i++) await new Promise(r=>setTimeout(r,100));
  const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url,output);
  const response = await fetch(url).catch(error => { throw new Error(output, {cause:error}); });
  assert.equal(response.status,200,output);
  await response.text();
  for(let i=0;i<100 && !events.some(e=>e.type==="network" && e.runtime==="server" && e.url.endsWith("/server-smoke") && e.state==="success");i++) await new Promise(r=>setTimeout(r,50));
  assert.ok(events.some(e=>e.type==="network" && e.runtime==="server" && e.url.endsWith("/server-smoke") && e.state==="success"),output + JSON.stringify(events.map(e=>[e.runtime,e.url,e.state])));
  browser = await require("playwright").chromium.launch({channel:"chrome",headless:true});
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(()=>globalThis.__tv_fetch_installed__);
  assert.equal(await page.evaluate(()=>globalThis.userHook),true);
  await page.evaluate(()=>fetch("/client-smoke"));
  for(let i=0;i<100 && !events.some(e=>e.type==="network" && e.runtime==="client" && e.url.endsWith("/client-smoke") && e.status===404);i++) await new Promise(r=>setTimeout(r,50));
  assert.ok(events.some(e=>e.type==="network" && e.runtime==="client" && e.url.endsWith("/client-smoke") && e.status===404));
  for(let i=0;i<100 && !events.some(e=>e.type==="seo" && e.rows.some(r=>r.value==="Streamed fixture title"));i++) await new Promise(r=>setTimeout(r,50));
  assert.ok(events.some(e=>e.type==="seo" && e.rows.some(r=>r.key==="Title" && r.value==="Streamed fixture title")));
  // Supply the dashboard's Axios build only after Next has compiled without it.
  await page.addScriptTag({path:path.resolve("client/node_modules/axios/dist/axios.min.js")});
  await page.evaluate(()=>window.axios.get("/test.png?case=unregistered",{adapter:"xhr"}));
  await page.getByText("Register Axios").click();
  await fs.writeFile(probe,clientCode.replace("Register Axios","Register again"));
  await page.getByText("Register again").click();
  await page.evaluate(async()=>{
    for (const adapter of ["xhr","fetch"]) {
      await window.axios.get("/test.png?case=default-"+adapter,{adapter});
      await window.axios.create().get("/test.png?case=created-"+adapter,{adapter});
    }
  });
  lateViewer = new WebSocket(debugUrl);
  const [replayed] = await once(lateViewer,"message",{signal:AbortSignal.timeout(5000)});
  assert.ok(JSON.parse(replayed).rows.some(r=>r.value==="Streamed fixture title"));
  await require("./test-social-images.cjs")({browser,page,port,debugUrl,security,url});
  const records = events.filter(e=>e.type==="network" && e.runtime==="client" && e.url?.includes("/test.png?case=") && e.state!=="pending");
  assert.equal(records.length,5);
  assert.equal(new Set(records.map(e=>e.url)).size,5);
  assert.ok(records.every(e=>e.status===200 && ["xhr","fetch"].includes(e.transport)));
  assert.doesNotMatch(output,/Can't resolve <dynamic>|Critical dependency: the request of a dependency is an expression/i);
  assert.ok((await removeAgent(fixture)).success);
  assert.equal(await fs.readFile(hook,"utf8"),userCode);
  assert.ok((await installAgent(fixture,"next-test")).success);
  assert.ok((await removeAgent(fixture)).success);
  assert.equal(await fs.readFile(hook,"utf8"),userCode);
  console.log("Next.js dev server and browser client smoke test passed");
} finally {
  await browser?.close();
  if(child && child.exitCode===null) {const closed=once(child,"close");child.kill();await closed;}
  viewer?.terminate(); lateViewer?.terminate(); sink.close();
  await fs.rm(fixture,{recursive:true,force:true});
}
