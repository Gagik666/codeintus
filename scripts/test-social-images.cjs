// Called by test-next-inspector.mjs with the installed Next agent and real debug hub.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
module.exports = async ({ browser, page, debugUrl, security, url, port }) => {
  const panel = await browser.newPage();
  panel.on("pageerror", (e) => console.error(e.message));
  const bundle = await build({
    stdin: {
      resolveDir: path.resolve("client"),
      loader: "tsx",
      contents: `
   import React from "react";
   import {createRoot} from "react-dom/client";
   import reducer,{addEvent} from "./src/redux/debugSlice/DebugSlice";
   import {SeoInspector} from "./src/components/home/debugPanel/components/SeoInspector";
   const root=createRoot(document.body);
   let state;
   new WebSocket(${JSON.stringify(debugUrl)}).onmessage=e=>{
     const data=JSON.parse(e.data);
     if(data.type!=="seo")return;
     state=reducer(state,addEvent(data));
     root.render(<SeoInspector snapshot={state.seo}/>);
   };
 `,
    },
    jsx: "automatic",
    bundle: true,
    outdir: "out",
    write: false,
  });
  await panel.route("**/api/editor/session", (r) =>
    r.fulfill({ json: { token: security.token, expiresAtMs: security.expiresAtMs } }),
  );
  await panel.goto("http://127.0.0.1:" + port);
  for (const f of bundle.outputFiles)
    if (f.path.endsWith(".css")) await panel.addStyleTag({ content: f.text });
  await panel.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".js")).text });
  const social = panel.locator("[data-social]");
  const choose = (name) => social.getByRole("button", { name, exact: true }).click();
  await social.locator("summary").first().click();
  const tag = (key, content) =>
    page.evaluate(
      ([key, content]) => {
        const m = document.querySelector("meta[data-social-test]") || document.createElement("meta");
        m.dataset.socialTest = "yes";
        m.setAttribute("property", key);
        m.content = content;
        document.head.appendChild(m);
      },
      [key, content],
    );
  async function rendered(width) {
    try {
      await panel.waitForFunction(
        (w) => {
          const img = document.querySelector("[data-social] article img");
          if (!img || !img.complete || img.naturalWidth !== w || img.offsetWidth < 1 || img.offsetHeight < 1)
            return false;
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, 1, 1);
          const pixel = ctx.getImageData(0, 0, 1, 1).data;
          return pixel[3] > 0 && (w !== 320 || pixel[0] > 180);
        },
        width,
        { timeout: 18000 },
      );
      await social.locator("article img").scrollIntoViewIfNeeded();
      assert.ok(await social.locator("article img").isVisible());
    } catch (e) {
      throw Error(await social.innerText(), { cause: e });
    }
  }
  await tag("og:image", "/card?v=1");
  for (const name of ["Telegram", "WhatsApp", "Facebook", "LinkedIn", "X", "Discord"]) {
    await choose(name);
    await rendered(320);
  }
  await choose("Production Readiness");
  for (const name of ["Telegram", "WhatsApp", "Facebook", "LinkedIn", "X", "Discord"]) {
    await choose(name);
    await rendered(320);
  }
  await social.getByText("Check original HTML manually").click();
  await social.locator("textarea").fill('<meta property="og:image" content="/card?v=1">');
  await rendered(320);
  await choose("Local Preview");
  await tag("og:image:secure_url", url + "/test.png");
  await rendered(1);
  await page.evaluate(() => window.history.pushState({}, "", "/next-route"));
  await tag("og:image:url", "/redirect");
  await rendered(320);
  await tag("og:image", "/missing.png");
  await social.getByText(/HTTP 404/).waitFor({ timeout: 15000 });
  await choose("X");
  await tag("twitter:image", "/test.png");
  await rendered(1);
  if (process.argv.includes("--live-images")) {
    await tag("og:image", "https://ogp.me/logo.png");
    await rendered(300);
  }
  console.log(
    "Chrome verified decoded, painted Next.js OG and static previews, all six layouts, readiness, SPA, redirects and HTTP 404",
  );
  await panel.close();
};
