// Render the real panel and styles in Chrome. Screenshots go to a fresh temp directory.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function main() {
  const output = await build({
    stdin: { contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { SeoInspector } from "./src/components/home/debugPanel/components/SeoInspector";
      import theme from "./src/components/home/debugPanel/DebugPanel.module.css";
      const rows = [
        ["Page","URL","https://example.org/guides/accessibility"],
        ["Page","Language","en"],
        ["Search","Title","Accessibility guide"],
        ["Search","Description","Practical checks for building accessible interfaces."],
        ["Search","Canonical","","Missing"],
        ["Search","robots","index, noindex","Conflicting directives"],
        ["Open Graph","og:title","Accessibility guide"],
        ["Open Graph","og:type","article"],
        ["Open Graph","og:url","https://example.org/guides/accessibility"],
        ["Open Graph","og:image","","Missing"],
        ["Twitter Card","twitter:card","summary"],
        ["JSON-LD","Structured data",JSON.stringify({"@type":"Article","headline":"Accessibility guide","version":2})],
      ].map(([section,key,value,issue=""])=>({section,key,value,issue}));
      createRoot(document.body.appendChild(document.createElement("main"))).render(
        <div className={theme.container}><SeoInspector snapshot={{rows,limited:false,facts:{status:200,redirects:0,h1:1,emptyHeadings:0,jumps:0,missingAlt:1,emptyAlt:2,internal:6,external:1,badLinks:0,unnamedLinks:0,main:1,hidden:0,partial:0}}} /></div>);
    `, resolveDir: path.resolve("client"), loader:"tsx" },
    bundle:true, jsx:"automatic", outdir:"out", write:false,
  });
  const browser = await chromium.launch({ channel:"chrome", headless:true });
  try {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(),"codeintus-seo-ui-"));
    const page = await browser.newPage();
    await page.route("http://localhost/", route => route.fulfill({contentType:"text/html",body:"<style>body{margin:0;background:#1e1e1e}main{height:100vh}</style>"}));
    await page.goto("http://localhost/");
    await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
    await page.addStyleTag({content:output.outputFiles.find(f=>f.path.endsWith(".css")).text});
    await page.addScriptTag({content:output.outputFiles.find(f=>f.path.endsWith(".js")).text});
    await page.getByText("19 chars").waitFor();
    assert.equal(await page.getByRole("link",{name:"https://example.org/guides/accessibility",exact:true}).getAttribute("href"),"https://example.org/guides/accessibility");
    await page.getByRole("button",{name:"Copy Title",exact:true}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"Accessibility guide");
    await page.locator('[data-metadata-section="JSON-LD"] > summary').click();
    await page.getByText("@type",{exact:true}).waitFor();
    await page.getByLabel("Severity",{exact:true}).selectOption("Warning");
    assert.ok(await page.locator("summary > [data-status]:not([data-status='Warning'])").count()===0);
    await page.getByLabel("Severity",{exact:true}).selectOption("All");
    const firstFinding = page.locator("summary > [data-status]").first().locator("..");
    await firstFinding.focus();
    await page.keyboard.press("Enter");
    assert.ok(await firstFinding.evaluate(el=>el.parentElement.open));
    await page.keyboard.press("Enter");
    await page.getByText("SEO Disclaimer",{exact:true}).waitFor({state:"attached"});
    for (const width of [900,360]) {
      await page.setViewportSize({width,height:850});
      await page.getByRole("heading",{name:"SEO audit"}).scrollIntoViewIfNeeded();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll("dd")].every(el=>el.scrollWidth <= el.clientWidth+1)));
      await page.screenshot({path:path.join(dir,width+".png")});
    }
    const social=page.locator("[data-social]");
    await page.route("**/api/editor/session",route=>route.fulfill({json:{token:"test",expiresAtMs:Date.now()+30000}}));
    await social.locator("summary").first().click();
    const choose=name=>social.getByRole("button",{name,exact:true}).click();
    for(const platform of ["Telegram","WhatsApp","Facebook","LinkedIn","X","Discord"]){
      await choose(platform);
      assert.equal(await social.locator("article").getAttribute("data-platform"),platform);
      assert.ok(await social.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await choose("Production Readiness");
    await social.getByText("Check original HTML manually").click();
    await social.locator("textarea").fill("<title>Initial title</title>");
    await social.getByText("Initial title",{exact:true}).waitFor();
    await social.getByLabel("Social severity").selectOption("Error");
    await page.route("**/api/social",route=>{
      assert.equal(route.request().headers().authorization,"Bearer test");
      if (route.request().postDataJSON().imageOnly) {
        return route.fulfill({status:400,json:{message:"Private or reserved destination blocked. Use a public host."}});
      }
      return route.fulfill({json:{agent:"Discordbot",robots:"allowed",crawler:{url:"https://example.org/",valid:true,chain:[200],type:"text/html",rows:[{key:"Title",value:"Production title"}]}}});
    });
    const sent=page.waitForRequest(req=>req.url().endsWith("/api/social"));
    await social.locator("textarea").fill('<meta property="og:image" content="https://storage.googleapis.com/bucket/picture.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&amp;X-Goog-Credential=fixture&amp;X-Goog-Signature=test">');
    assert.equal((await sent).postDataJSON().url,"https://storage.googleapis.com/bucket/picture.jpg");
    await social.getByRole("alert").filter({hasText:"Private or reserved destination blocked"}).waitFor();
    assert.equal(await social.getByText("Production Validation").count(),0);
    assert.equal(await social.getByText("Open Social Preview Checker",{exact:false}).getAttribute("href"),"/social-preview");
    await choose("Local Preview");
    for(const width of [360,900]){
      await page.setViewportSize({width,height:850});
      await social.scrollIntoViewIfNeeded();
      await social.screenshot({path:path.join(dir,"social-"+width+".png")});
    }
    console.log("SEO panel Chrome checks passed. Screenshots:",dir);
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
