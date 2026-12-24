import { anonymousImageUrl } from "../socialImageUrl";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";

export function publicUrl(raw: string, base?: URL) {
  const url = new URL(raw, base);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    url.href.length > 2048 ||
    !url.hostname.includes(".") ||
    /(?:^|\.)(localhost|internal|local|home|lan|onion|arpa)\.?$/i.test(url.hostname) ||
    [...url.searchParams.keys()].some((key) =>
      /token|key|password|auth|secret|session|signature|credential|^sig$/i.test(key),
    )
  )
    throw Error("Unsupported URL");
  if (ipaddr.isValid(url.hostname) && !publicAddress(url.hostname)) throw Error("Blocked address");
  url.hash = "";
  return url;
}

export function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== "unicast") return false;
  // Azure's platform virtual IP is reachable from within VMs.
  return ip.kind() === "ipv4"
    ? address !== "168.63.129.16"
    : ip.match(ipaddr.parse("2000::"), 3) && !ip.match(ipaddr.parse("2002::"), 16);
}

export interface Resource {
  url: URL;
  chain: number[];
  hops: string[];
  type: string;
  body: Buffer;
  restricted: boolean;
}

export async function readPublic(
  url: URL,
  agent: string,
  limit: number,
  signal: AbortSignal,
  kind: "page" | "image" = "page",
): Promise<Resource> {
  const chain: number[] = [];
  const hops: string[] = [];
  for (;;) {
    url = publicUrl(url.href);
    signal.throwIfAborted();
    let onAbort: () => void;
    const addresses = await Promise.race([
      lookup(url.hostname, { all: true }),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", (onAbort = () => reject(Error("Timeout"))), { once: true }),
      ),
    ]).finally(() => signal.removeEventListener("abort", onAbort));
    if (!addresses.length || addresses.some((a) => !publicAddress(a.address))) throw Error("Blocked address");
    const pinned = addresses.find((a) => a.family === 4) ?? addresses[0];
    const client = url.protocol === "https:" ? https : http;
    const step = await new Promise<{ next?: string; result?: Resource }>((resolve, reject) => {
      const request = client.get(
        url,
        {
          agent: false,
          signal,
          family: pinned.family,
          rejectUnauthorized: true,
          lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
          headers: { "User-Agent": agent, "Accept-Encoding": "identity", Accept: "*/*" },
        },
        (response) => {
          const code = response.statusCode ?? 0;
          chain.push(code);
          hops.push(url.origin + url.pathname);
          const headers = response.headers;
          if ([301, 302, 303, 307, 308].includes(code) && headers.location) {
            response.destroy();
            resolve({ next: headers.location });
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on("error", reject);
          response.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > limit) response.destroy(Error("Oversized"));
            else chunks.push(chunk);
          });
          response.on("end", () =>
            resolve({
              result: {
                url,
                chain,
                hops,
                body: Buffer.concat(chunks),
                type: (headers["content-type"] ?? "")
                  .split(";")[0]
                  .trim()
                  .toLowerCase()
                  .replace(/[^a-z0-9+./-]/g, "")
                  .slice(0, 64),
                restricted: /noindex|none|noimageindex/i.test(String(headers["x-robots-tag"] ?? "")),
              },
            }),
          );
        },
      );
      request.on("error", reject);
    });
    if (step.result) return step.result;
    if (chain.length > 4 || !step.next) throw Error("Redirect limit");
    const next = kind === "image" ? publicUrl(anonymousImageUrl(step.next, url).href) : publicUrl(step.next, url);
    if (url.protocol === "https:" && next.protocol !== "https:") throw Error("TLS downgrade");
    url = next;
  }
}
