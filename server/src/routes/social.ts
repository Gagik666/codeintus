import { anonymousImageUrl } from "../utils/socialImageUrl";
import type { RequestHandler } from "express";
import { metadata } from "../utils/socialMetadata";
import { imageSize } from "image-size";
import robotsParser from "robots-parser";
import {
  LocalApiExecutionGuard,
  enforceLocalApiHttpSecurity,
  type LocalApiSecurityConfig,
} from "../skills/localApiSecurity";
import type { UiOriginPolicy } from "../utils/security/uiOriginPolicy";
import { redactSensitiveText } from "../utils/security/secretRedactor";
import { publicUrl, readPublic, type Resource } from "../utils/security/publicResource";

const agents = {
  Telegram: "TelegramBot (like TwitterBot)",
  WhatsApp: "WhatsApp/2.22.20.72 A",
  Facebook: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  LinkedIn: "LinkedInBot/1.0",
  X: "Twitterbot/1.0",
  Discord: "Discordbot/2.0",
};
const browser =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
function display(value: string, url = false) {
  const clean = redactSensitiveText(value.slice(0, 1024)).text.replace(/(https?:\/\/)[^/\s]*@/gi, "$1");
  return url ? clean.split(/[?#]/)[0] : clean;
}
const summary = (r: Resource) => ({
  url: display(r.url.origin + r.url.pathname),
  chain: r.chain,
  hops: r.hops?.map((path) => display(path, true)),
  type: r.type,
  restricted: r.restricted,
});
const successful = (r: Resource) => r.chain[r.chain.length - 1] === 200;

function dimensions(resource: Resource) {
  const { width, height, type } = imageSize(resource.body);
  const mime = "image/" + (type === "jpg" ? "jpeg" : type);
  const safe =
    ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"].includes(mime) &&
    mime === resource.type &&
    width * height <= 16000000;
  return {
    width,
    height,
    format: mime,
    preview: safe ? "data:" + mime + ";base64," + resource.body.toString("base64") : undefined,
  };
}

export async function inspectSocial(
  raw: string,
  platform: keyof typeof agents,
  signal: AbortSignal,
  read = readPublic,
) {
  const url = publicUrl(raw);
  const agent = agents[platform];
  const robots = new Map<string, Promise<Resource | null>>();
  async function access(target: URL) {
    const path = new URL("/robots.txt", target);
    if (!robots.has(path.href))
      robots.set(
        path.href,
        read(path, agent, 64000, signal).catch(() => null),
      );
    const file = await robots.get(path.href);
    if (!file) return "unknown";
    if (file.chain[file.chain.length - 1] === 404) return "absent";
    const text = file.body.toString();
    if (
      !successful(file) ||
      file.type !== "text/plain" ||
      text.split("\n").some((line) => line.split("*").length > 3 || line.length > 1024)
    )
      return "unknown";
    const allowed = robotsParser(path.href, text).isAllowed(target.href, agent.split(/[ /]/)[0]);
    return allowed === undefined ? "unknown" : allowed ? "allowed" : "disallowed";
  }
  async function page(ua: string) {
    const response = await read(url, ua, 1024 * 1024, signal);
    const valid = successful(response) && response.type === "text/html";
    const { rows, limited } = valid ? metadata(response.body.toString()) : { rows: [], limited: false };
    const keys = platform === "X" ? ["twitter:image", "twitter:image:src"] : [];
    keys.push("og:image", "og:image:url", "og:image:secure_url");
    const image = keys.map((k) => rows.find((r) => r.key === k && r.value.trim())?.value).find(Boolean);
    return {
      response,
      image,
      report: {
        ...summary(response),
        valid,
        limited,
        rows: rows.map((r) => ({
          ...r,
          value: display(r.value, /^(og:url|og:image|twitter:image)/.test(r.key)),
        })),
      },
    };
  }
  const failures: Record<string, string> = {};
  function failure(key: string, error: unknown) {
    const code = String((error as NodeJS.ErrnoException)?.code ?? "");
    const message = error instanceof Error ? error.message : "";
    if (/CERT|SSL|TLS|SELF_SIGNED|ISSUER/.test(code)) failures[key] = "TLS validation failed";
    else if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) failures[key] = "DNS lookup failed";
    else if (signal.aborted) failures[key] = "Timed out";
    else
      failures[key] = [
        "Oversized",
        "Unsupported URL",
        "Redirect limit",
        "TLS downgrade",
        "Blocked address",
      ].includes(message)
        ? message
        : "Connection or response failed";
    return null;
  }
  const [standard, crawler] = await Promise.all([
    page(browser).catch((e) => failure("Browser", e)),
    page(agent).catch((e) => failure("Crawler", e)),
  ]);
  const result = {
    failures,
    standard: standard?.report,
    crawler: crawler?.report,
    agent,
    robots: crawler ? await access(crawler.response.url) : "unknown",
  };
  if (!crawler?.image) return { ...result, image: null };
  try {
    const resource = await read(
      publicUrl(anonymousImageUrl(crawler.image, crawler.response.url).href),
      agent,
      4 * 1024 * 1024,
      signal,
      "image",
    );
    const info = { ...summary(resource), bytes: resource.body.length, robots: await access(resource.url) };
    if (!successful(resource)) return { ...result, image: info };
    try {
      return { ...result, image: { ...info, ...dimensions(resource) } };
    } catch {
      return { ...result, image: info };
    }
  } catch (error) {
    failure("Image", error);
    return { ...result, image: "unavailable" as const };
  }
}

// Send only fixed diagnostic text. Node errors can contain signed request URLs.
function diagnostic(error: unknown, aborted: boolean) {
  const code = (error as NodeJS.ErrnoException)?.code ?? "";
  if (aborted) return "Request timed out. Check the origin response time.";
  if (/CERT|SSL|TLS|SELF_SIGNED|ISSUER/.test(code))
    return "TLS verification failed. Check the certificate chain.";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "DNS lookup failed. Check the host name.";
  switch (error instanceof Error ? error.message : "") {
    case "Oversized":
      return "Resource exceeds the size limit. Use an image under 4 MiB.";
    case "Blocked address":
      return "Private or reserved destination blocked. Use a public host.";
    case "Unsupported URL":
      return "Use a public HTTP(S) URL on a default port without credentials or secret query parameters.";
    case "Redirect limit":
      return "Too many redirects. Use the final image URL.";
    case "TLS downgrade":
      return "HTTPS redirected to HTTP. Use an HTTPS destination.";
  }
  return code === "ERR_INVALID_URL"
    ? "Invalid URL. Check the image address."
    : "Could not connect to the resource. Check public access.";
}

let active = 0;
export function socialRoute(
  policy: UiOriginPolicy,
  security: LocalApiSecurityConfig,
  localImage?: (id: string, url: string, signal: AbortSignal) => Promise<unknown>,
): RequestHandler {
  const guard = new LocalApiExecutionGuard(security);
  return async (req, res) => {
    if (!policy.validateLaunchOriginHeaders(req).allowed) {
      res.sendStatus(403);
      return;
    }
    if (!enforceLocalApiHttpSecurity(req, res, security)) return;
    const { url, platform } = req.body ?? {};
    if (
      typeof url !== "string" ||
      typeof platform !== "string" ||
      !Object.prototype.hasOwnProperty.call(agents, platform)
    ) {
      res.status(400).json({ message: "Supply a URL and a supported social platform." });
      return;
    }
    if (!guard.checkHttpRateLimit("social") || active >= 2) {
      res.sendStatus(429);
      return;
    }
    active++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    res.on("close", () => controller.abort());
    try {
      if (req.body.imageOnly === true) {
        if (typeof req.body.documentId === "string") {
          const data = await localImage?.(req.body.documentId, url, controller.signal);
          res.set("Cache-Control", "no-store");
          if (!data || typeof data !== "object") {
            res.json({ error: "agent" });
            return;
          }
          const { preview, width, height, bytes, error, status } = data as Record<string, unknown>;
          if (
            typeof preview === "string" &&
            preview.length <= 400000 &&
            /^data:image\/(webp|png);base64,[a-zA-Z0-9+/]+=*$/.test(preview) &&
            typeof width === "number" &&
            typeof height === "number" &&
            typeof bytes === "number" &&
            width > 0 &&
            height > 0 &&
            width * height <= 16000000 &&
            bytes > 0 &&
            bytes <= 4194304
          ) {
            res.json({ preview, width, height, bytes });
          } else {
            res.json({
              error: typeof error === "string" && /^[a-z]{1,16}$/.test(error) ? error : "decode",
              status: typeof status === "number" ? status : undefined,
            });
          }
          return;
        }
        const image = await readPublic(
          publicUrl(anonymousImageUrl(url).href),
          browser,
          4 * 1024 * 1024,
          controller.signal,
          "image",
        );
        if (!successful(image)) {
          res.json({ error: "http", status: image.chain[image.chain.length - 1] });
          return;
        }
        try {
          const info = dimensions(image);
          if (!info.preview) {
            res.json({ error: info.width * info.height > 16000000 ? "dimensions" : "mime" });
            return;
          }
          res.set("Cache-Control", "no-store").json({ ...info, bytes: image.body.length });
        } catch {
          res.json({ error: "decode" });
        }
        return;
      }
      const report = await inspectSocial(url, platform as keyof typeof agents, controller.signal);
      res.set("Cache-Control", "no-store").json(report);
    } catch (error) {
      res.status(400).json({ message: diagnostic(error, controller.signal.aborted) });
    } finally {
      clearTimeout(timer);
      controller.abort();
      active--;
    }
  };
}
