const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const { metadata } = require("../server/dist/utils/socialMetadata");
const { inspectSocial, socialRoute } = require("../server/dist/routes/social");
const { readPublic, publicAddress, publicUrl } = require("../server/dist/utils/security/publicResource");
const { anonymousImageUrl } = require("../server/dist/utils/socialImageUrl");
const target = {};
const source = buildSync({
  entryPoints: ["client/src/components/home/debugPanel/seo/social.ts"],
  bundle: true,
  write: false,
  format: "cjs",
}).outputFiles[0].text;
new Function("module", source)(target);
const { validate, card, differences, platforms } = target.exports;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const origin = "https://example.org/";
const head =
  '<title>Test &amp; page</title><meta name="description" content="HTML summary"><meta property="og:title" content="Card"><meta property="og:type" content="article"><meta property="og:url" content="https://example.org/"><meta property="og:image" content="https://example.org/image"><meta property="og:description" content="OG summary"><meta name="twitter:title" content="X card">';
async function transportChecks() {
  const dns = require("node:dns/promises");
  const https = require("node:https");
  const { Readable } = require("node:stream");
  const { EventEmitter } = require("node:events");
  const originalLookup = dns.lookup,
    originalGet = https.get;
  let calls = 0,
    queries = 0;
  try {
    dns.lookup = async () => [{ family: 4, address: ++queries === 1 ? "93.184.216.34" : "127.0.0.1" }];
    https.get = (url, options, callback) => {
      calls++;
      assert.equal(options.agent, false);
      assert.equal(options.rejectUnauthorized, true);
      assert.ok(!options.headers.Cookie && !options.headers.Authorization);
      options.lookup(url.hostname, {}, (_, address) => assert.equal(address, "93.184.216.34"));
      const res = Readable.from([Buffer.from("oversized fixture")]);
      res.statusCode = url.pathname === "/body" ? 200 : 302;
      res.headers = {
        location:
          url.pathname === "/signed"
            ? "https://storage.googleapis.com/body?X-Goog-Credential=fixture&X-Goog-Signature=private"
            : "/again",
      };
      assert.equal(url.search, "");
      callback(res);
      return new EventEmitter();
    };
    await assert.rejects(readPublic(new URL(origin), "test", 100, AbortSignal.timeout(500)), /Blocked/);
    assert.equal(calls, 1);
    queries = 0;
    await assert.rejects(
      readPublic(new URL(origin + "body"), "test", 4, AbortSignal.timeout(500)),
      /Oversized/,
    );
    dns.lookup = async () => [
      { family: 4, address: "93.184.216.34" },
      { family: 4, address: "10.0.0.1" },
    ];
    await assert.rejects(readPublic(new URL(origin), "test", 100, AbortSignal.timeout(500)), /Blocked/);
    assert.equal(calls, 2);
    dns.lookup = async () => [{ family: 4, address: "93.184.216.34" }];
    await assert.rejects(
      readPublic(new URL(origin + "signed"), "test", 100, AbortSignal.timeout(500)),
      /Unsupported URL/,
    );
    const resource = await readPublic(
      new URL(origin + "signed"),
      "test",
      100,
      AbortSignal.timeout(500),
      "image",
    );
    assert.deepEqual(resource.chain, [302, 200]);
    assert.equal(resource.url.href, "https://storage.googleapis.com/body");
    await assert.rejects(readPublic(new URL(origin), "test", 100, AbortSignal.timeout(500)), /Redirect limit/);
    dns.lookup = () => new Promise(() => {});
    const controller = new AbortController();
    const pending = readPublic(new URL(origin), "test", 100, controller.signal);
    controller.abort();
    await assert.rejects(pending, /Timeout/);
  } finally {
    dns.lookup = originalLookup;
    https.get = originalGet;
  }
}
async function routeLimits() {
  const { initializeLocalApiSecurity } = require("../server/dist/skills/localApiSecurity");
  const config = initializeLocalApiSecurity({ port: 3333, writeRuntimeFile: false, rateLimitMaxRequests: 4 });
  const policy = { validateLaunchOriginHeaders: () => ({ allowed: true }) };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const route = socialRoute(policy, config, () => gate);
  const req = {
    headers: { host: "localhost:3333", origin: "http://localhost:3333", authorization: "Bearer " + config.token },
    body: { url: origin, platform: "Telegram", imageOnly: true, documentId: "fixture" },
  };
  async function run() {
    let status = 200;
    await route(req, { on() {}, set() {}, json() {}, sendStatus(code) { status = code; } });
    return status;
  }
  const pending = [run(), run()];
  assert.equal(await run(), 429);
  release(null);
  assert.deepEqual(await Promise.all(pending), [200, 200]);
  assert.equal(await run(), 200);
  assert.equal(await run(), 429);
}
async function main() {
  await routeLimits();
  await transportChecks();
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "10.1.2.3",
    "172.17.0.1",
    "192.168.1.1",
    "168.63.129.16",
    "100.64.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "fe80::1",
    "2002:7f00:1::",
  ])
    assert.equal(publicAddress(address), false, address);
  for (const value of [
    "file:///etc/passwd",
    "http://user:pass@example.org",
    "https://example.org:3333",
    "https://example.org/?token=x",
    "http://host.local",
  ])
    assert.throws(() => publicUrl(value));
  for (const host of ["127.1", "0xa9fea9fe", "2130706433"])
    await assert.rejects(
      readPublic(new URL("http://" + host), "test", 200, AbortSignal.timeout(500)),
      /Blocked/,
    );
  const initial = metadata(head);
  assert.equal(initial.rows[0].value, "Test & page");
  const streamed = metadata(
    head + '<body><meta property="og:title" content="Later"><script>document.title="Injected"</script>',
  );
  assert.ok(streamed.rows.at(-1).outside);
  assert.ok(validate(streamed.rows, "Telegram", false).some((f) => f.title.includes("conflicts")));
  assert.equal(metadata('<script>document.title="CSR"</script>').rows.length, 0);
  assert.equal(card(initial.rows.slice(0, 2), "X").description, "HTML summary");
  assert.ok(differences(initial.rows, streamed.rows).length);
  assert.ok(
    validate([{ key: "og:image", value: "/relative" }], "Facebook", false).some((f) =>
      f.title.includes("relative"),
    ),
  );
  const object = "https://storage.googleapis.com/example-bucket/profile%20images/preview.jpg";
  const query =
    "X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test%40example.org%2Fscope&X-Goog-Date=20261217T120000Z&X-Goog-Expires=86400&X-Goog-SignedHeaders=host&X-Goog-Signature=fixture";
  const signed = object + "?" + query;
  assert.throws(() => publicUrl(signed), /Unsupported URL/);
  assert.equal(publicUrl(anonymousImageUrl(signed).href).href, object);
  assert.equal(anonymousImageUrl(signed + "&generation=123").search, "?generation=123");
  for (const unsafe of [
    signed + "&token=private",
    signed.replace("googleapis.com", "googleapis.com.example.org"),
    signed.replace("storage.googleapis.com", "127.0.0.1"),
    signed.replace("storage.", "user:password@storage."),
  ]) {
    assert.throws(() => publicUrl(anonymousImageUrl(unsafe).href));
  }
  const calls = [];
  const signedReport = await inspectSocial(origin, "Telegram", AbortSignal.timeout(500), async (url) => {
    calls.push(url.href);
    const image = url.href === object;
    return {
      url,
      chain: [200],
      type: image ? "image/png" : "text/html",
      restricted: false,
      body: image
        ? png
        : Buffer.from(head.replace("https://example.org/image", signed.replaceAll("&", "&amp;"))),
    };
  });
  assert.ok(calls.includes(object));
  assert.ok(signedReport.image.preview);
  assert.doesNotMatch(JSON.stringify([calls, signedReport]), /X-Goog-|test%40example/);
  const inaccessible = await inspectSocial(origin, "Telegram", AbortSignal.timeout(500), async (url) => {
    const image = url.href === object;
    return {
      url,
      chain: [image ? 403 : 200],
      type: image ? "text/plain" : "text/html",
      restricted: false,
      body: Buffer.from(image ? "Forbidden" : head.replace("https://example.org/image", signed)),
    };
  });
  assert.equal(inaccessible.image.preview, undefined);
  assert.deepEqual(inaccessible.image.chain, [403]);
  const relative = await inspectSocial(origin, "Discord", AbortSignal.timeout(500), async (url) => {
    const image = url.pathname === "/assets/preview";
    return {
      url,
      chain: [200],
      type: image ? "image/png" : "text/html",
      restricted: false,
      body: image ? png : Buffer.from(head.replace("https://example.org/image", "/assets/preview?version=1")),
    };
  });
  assert.ok(relative.image.preview);
  let missing = false;
  const read = async (url, agent) => {
    const robot = url.pathname === "/robots.txt",
      image = url.pathname === "/image";
    const body = robot
      ? "User-agent: Twitterbot\nDisallow: /"
      : image
        ? png
        : agent.startsWith("Mozilla")
          ? head.replace("Card", "Ordinary")
          : head;
    return {
      url,
      chain: image && missing ? [403] : [301, 200],
      type: robot ? "text/plain" : image ? "image/png" : "text/html",
      restricted: false,
      body: Buffer.from(body),
    };
  };
  for (const platform of Object.keys(platforms)) {
    const result = await inspectSocial(origin, platform, AbortSignal.timeout(500), read);
    assert.equal(result.image.width, 1);
    assert.equal(result.image.format, "image/png");
    assert.equal(card(result.crawler.rows, platform).title, platform === "X" ? "X card" : "Card");
    if (platform === "X") assert.equal(result.robots, "disallowed");
    const issues = validate(result.crawler.rows, platform, false, result);
    assert.ok(issues.some((i) => i.title.includes("metadata differ")));
    assert.ok(issues.every((i) => i.source.startsWith("https://") && i.impact && i.fix));
    if (platform === "WhatsApp") assert.ok(issues.some((i) => i.title.includes("WhatsApp")));
  }
  missing = true;
  const failure = await inspectSocial(origin, "X", AbortSignal.timeout(500), read);
  assert.ok(validate(failure.crawler.rows, "X", false, failure).some((i) => i.level === "Error"));
  console.log(
    "Social metadata, profiles, SSR/CSR, image properties, robots, differences and private address tests passed",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
