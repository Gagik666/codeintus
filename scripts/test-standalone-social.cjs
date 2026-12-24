// Build server and client first. --live exercises real public sites.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { chromium } = require("playwright");
const live = process.argv.includes("--live");

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ct-social-"));
  const shots = process.env.SOCIAL_SHOTS || path.join(root, "screenshots");
  const port = await (await import("get-port")).default();
  const host = "http://127.0.0.1:" + port;
  const server = spawn(process.execPath, [path.resolve("server/dist/socialServer.js")], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let browser;
  try {
    await once(server.stdout, "data", { signal: AbortSignal.timeout(8000) });
    assert.equal((await fetch(host + "/api/project-id")).status, 404);
    assert.equal((await fetch(host + "/api/agent/status")).status, 404);
    assert.deepEqual(await fs.readdir(root), []);
    assert.equal(
      (await fetch(host + "/api/social", { method: "POST", headers: { Origin: host } })).status,
      401,
    );
    assert.equal(
      (await fetch(host + "/api/social", { method: "POST", headers: { Origin: "https://example.org" } }))
        .status,
      403,
    );
    await fs.mkdir(shots, { recursive: true });
    console.log("Screenshots", shots);
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const p = await browser.newPage({ viewport: { width: 1360, height: 960 } });
    const sockets = [],
      api = new Set();
    p.on("websocket", (s) => sockets.push(s.url()));
    p.on("request", (r) => {
      if (r.url().startsWith(host + "/api/")) api.add(new URL(r.url()).pathname);
    });
    p.on("pageerror", (e) => console.error(e.message));
    await p.goto(host);
    const input = p.getByLabel("Public page URL");
    const click = (name) => p.getByRole("button", { name, exact: true }).click();
    async function check(url) {
      await input.fill(url);
      const response = p.waitForResponse((r) => r.url() === host + "/api/social");
      await click("Check URL");
      return response;
    }
    assert.equal((await check("http://127.0.0.1/")).status(), 400);
    await p.getByRole("alert").waitFor();
    assert.equal((await check("https://example.org/?token=fixture")).status(), 400);
    await p.getByRole("alert").waitFor();
    await input.fill("not-a-url");
    assert.equal(await input.evaluate((el) => el.validity.valid), false);
    if (live) {
      for (const url of [
        ...(process.env.CODEINTUS_SOCIAL_URLS || "").split(",").filter(Boolean),
        "https://ogp.me/",
        "https://example.org/",
      ]) {
        const first = await check(url);
        for (const platform of ["Telegram", "WhatsApp", "Facebook", "LinkedIn", "X", "Discord"]) {
          let response = first;
          if (platform !== "Telegram") {
            const next = p.waitForResponse((r) => r.url() === host + "/api/social");
            await click(platform);
            response = await next;
          }
          const data = await response.json();
          assert.doesNotMatch(JSON.stringify(data), /X-Goog-Credential|X-Goog-Signature/i);
          console.log(
            url,
            platform,
            data.crawler?.chain,
            data.image?.chain,
            data.image?.width,
            data.failures,
          );
          assert.ok(data.crawler?.valid);
          const article = p.locator('article[data-platform="' + platform + '"]');
          await article.waitFor();
          if (url.includes("example.org")) {
            assert.equal(await article.locator("img").count(), 0);
            break;
          }
          const img = article.locator("img");
          assert.ok(data.image?.preview);
          await img.scrollIntoViewIfNeeded();
          assert.ok(await img.isVisible());
          assert.ok(
            await img.evaluate(async (i) => {
              await i.decode();
              const ctx = document.createElement("canvas").getContext("2d");
              ctx.drawImage(i, 0, 0, 1, 1);
              return (
                i.naturalWidth > 0 &&
                i.clientWidth > 0 &&
                i.clientHeight > 0 &&
                ctx.getImageData(0, 0, 1, 1).data[3] === 255
              );
            }),
          );
          if (url.includes("/es/")) {
            await p.screenshot({ path: path.join(shots, platform + ".png"), fullPage: true });
            if (platform === "Telegram") {
              await click("Small image");
              await click("Large image");
            }
          }
          if (url.includes("ogp.me")) break;
        }
        await input.fill("");
        await click("Telegram");
      }
    }
    assert.deepEqual(sockets, []);
    assert.deepEqual([...api].sort(), ["/api/editor/session", "/api/social"]);
    console.log("PASS project-free, agent-free checker");
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
