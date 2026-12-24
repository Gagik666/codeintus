const assert = require("node:assert/strict");
const {JSDOM} = require("jsdom");
const {buildSync} = require("esbuild");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const bundle = buildSync({
  stdin:{contents:`
    import {setupSeoInspector} from "./codeIntusAgent/interceptors/seoInspector";
    import {DEFAULT_CAPTURE_CONFIG, safeSerializeValue} from "./codeIntusAgent/shared";
    window.install = send => setupSeoInspector({uid:()=>"document",send,config:DEFAULT_CAPTURE_CONFIG,onDispose:fn=>window.stopSeo=fn,
      safeSerialize: safeSerializeValue});`, resolveDir:process.cwd()},
  bundle:true,write:false,format:"iife"
}).outputFiles[0].text;
const wait = () => new Promise(resolve => setTimeout(resolve,130));
async function main() {
  const dom = new JSDOM('<html lang="en"><head><title>Home</title><meta name="description" content=""></head><body></body></html>',
    {url:"https://example.org/?token=private-value",runScripts:"outside-only"});
  const {window} = dom;
  const {document,history} = window;
  const events = [];
  const row = key => events.at(-1).rows.find(item=>item.key===key);
  try {
    window.eval(bundle);
    window.install(event => events.push(event));
    window.install(event => events.push(event));
    await wait();
    assert.equal(events.length,1);
    assert.equal(row("Title").value,"Home");
    assert.equal(row("Canonical").issue,"Missing");
    assert.equal(row("Description").issue,"Empty");
    assert.ok(!row("URL").value.includes("private-value"));
    document.body.insertAdjacentHTML("beforeend", `
      <meta name="description" content="Another">
      <meta name="robots" content="index,noindex">
      <meta property="og:image" content="/photo.png">
      <meta name="twitter:image" content="https://storage.googleapis.com/bucket/preview.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&amp;X-Goog-Credential=example%40example.org&amp;X-Goog-Signature=private-signature">
      <meta name="twitter:card" content="invalid">
      <link rel="alternate" hreflang="x-default" href="/">
      <link rel="canonical" href="javascript:void(0)">
      <script type="application/ld+json">{"@type":"Article","password":"json-secret"}</script>
      <script type="application/ld+json">{bad}</script>`);
    await wait();
    assert.equal(events.length,2);
    assert.match(row("Description").issue,/Duplicate/);
    assert.equal(row("robots").issue,"Conflicting directives");
    assert.equal(row("Canonical").issue,"Invalid URL");
    assert.equal(row("og:image").value,"https://example.org/photo.png");
    assert.equal(row("twitter:image").value,"https://storage.googleapis.com/bucket/preview.jpg");
    assert.doesNotMatch(JSON.stringify(events),/X-Goog-|private-signature/);
    assert.equal(row("twitter:card").issue,"Unverified card type");
    assert.equal(row("x-default").value,"https://example.org/");
    assert.ok(!JSON.stringify(events).includes("json-secret"));
    assert.ok(events.at(-1).rows.some(r=>r.issue==="Invalid JSON"));
    document.body.append(document.createElement("div"));
    document.title="Home";
    await wait();
    assert.equal(events.length,2);
    history.pushState({},"","/two");
    await wait();
    assert.equal(row("URL").value,"https://example.org/two");
    history.replaceState({},"","/three");
    document.documentElement.lang = "bad tag";
    document.querySelector("link[rel=canonical]").remove();
    await wait();
    assert.equal(events.length,4);
    assert.equal(row("URL").value,"https://example.org/three");
    assert.equal(row("Language").issue,"Invalid language tag");
    assert.equal(row("Canonical").issue,"Missing");
    document.body.insertAdjacentHTML("beforeend",'<main><h1>Guide</h1><h3></h3><img alt=""><img><a href="/doc">Docs</a></main>' + "<i></i>".repeat(2050));
    await wait();
    assert.equal(events.at(-1).facts.partial,1);
    assert.equal(events.at(-1).facts.emptyAlt,1);
    assert.equal(events.at(-1).facts.missingAlt,1);
    assert.equal(events.at(-1).facts.jumps,1);
    assert.equal(events.at(-1).facts.internal,1);
    window.stopSeo();
    Object.defineProperty(window.navigator,"product",{value:"ReactNative"});
    window.install(event=>events.push(event));
    history.replaceState({},"","/native");
    await wait();
    assert.equal(events.length,5);
  } finally { window.close(); }
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(),"ct-seo-html-"));
  const html = "<html><head><title>Standalone</title></head><body>\n</body></html>";
  const standalone = new JSDOM(html,{url:"https://example.org/",runScripts:"outside-only"});
  try {
    await fs.mkdir(path.join(fixture,"public"));
    await fs.writeFile(path.join(fixture,"public/index.html"),html);
    await fs.writeFile(path.join(fixture,"package.json"),JSON.stringify({dependencies:{"react-scripts":"5"}}));
    const {installAgent,removeAgent} = require("../server/dist/utils/agent/agentInstaller");
    const result = await installAgent(fixture,"html");
    assert.ok(result.success,result.error);
    const frames = [];
    standalone.window.WebSocket = class {
      readyState = 1;
      constructor(){ queueMicrotask(()=>this.onopen()); }
      send(raw){frames.push(JSON.parse(raw));}
    };
    standalone.window.eval(await fs.readFile(result.agentFile,"utf8"));
    await wait();
    assert.ok(frames.some(e=>e.type==="seo" && e.rows.some(r=>r.value==="Standalone")));
    assert.ok((await removeAgent(fixture)).success);
  } finally {
    standalone.window.close();
    await fs.rm(fixture,{recursive:true,force:true});
  }
  console.log("SEO capture, validation, navigation, deduplication and standalone installation passed");
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
