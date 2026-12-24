import type { RuntimeInfo } from "../../../../redux/debugSlice/types";

export function runtimeLabel(info: RuntimeInfo) {
  const name = info.platform === "Node.js" && info.engine ? "" : info.platform;
  return [name, info.engine, info.os, info.device, info.browser].filter(Boolean).join(" · ");
}

// Filtering the event timeline to a Next server must not drop its browser
// companion from the application metadata or document inspectors.
export function applicationRuntimes(runtimes: RuntimeInfo[], selected?: string) {
  if (!selected) return runtimes;
  const stream = runtimes.find(r => r.streamId === selected);
  if (stream?.platform === "Next.js server") {
    return runtimes.filter(r => r === stream || r.platform === "Next.js client");
  }
  return stream ? [stream] : [];
}

// A mobile browser is still a web runtime. Next.js may have both sockets
// connected, with only the browser providing document and proxy support.
export function capabilities(runtimes: RuntimeInfo[], hasSnapshot: boolean) {
  const browser = runtimes.some(r => r.platform === "Web" || r.platform === "Next.js client");
  const legacy = !runtimes.length || runtimes.every(r => r.platform === "Unknown");
  return {
    seo: browser || (legacy && hasSnapshot),
    proxy: browser || legacy,
    runtimeFilter: legacy || runtimes.some(r => r.platform.startsWith("Next.js")) ||
      (runtimes.some(r => r.platform === "Node.js") && runtimes.length > 1),
  };
}
