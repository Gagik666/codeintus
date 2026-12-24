import type { TreeViewerBridge } from "../shared";

const INSTALLED_KEY = "__tv_console_installed__";

// React Flight replays server output in the browser with a styled Server badge.
// Keep the native output but don't send a second, client-labelled copy.
function isServerReplay(args: unknown[]): boolean {
  return typeof args[0] === "string" && args[0].startsWith("%c%s%c") &&
    typeof args[1] === "string" && args[1].includes("background:") &&
    args[2] === " Server " && args[3] === "";
}

// Next dev also mirrors browser warnings back into Node. Check the caller
// only for its exact prefix so application logs with the same text survive.
function isBrowserReplay(args: unknown[]): boolean {
  return typeof args[0] === "string" &&
    /^(?:\x1b\[36m)?\[browser\](?:\x1b\[39m)?$/.test(args[0]) &&
    /browser-logs[\\/]receive-logs\.[jt]s/.test(new Error().stack ?? "");
}

export function setupConsoleInterceptor(bridge: TreeViewerBridge, server = false): void {
  const g = globalThis as typeof globalThis & { [INSTALLED_KEY]?: boolean };
  if (g[INSTALLED_KEY]) return;
  g[INSTALLED_KEY] = true;
  let capturing = false;
  let active = true;
  const restore: Array<() => void> = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[level];
    if (typeof original !== "function") continue;
    const wrapped = (...args: unknown[]) => {
      if (capturing || !active) return original.apply(console, args);
      capturing = true;
      try {
        const result = original.apply(console, args);
        try {
          if (!(server ? isBrowserReplay(args) : bridge.isWeb && isServerReplay(args))) {
            bridge.send({
              id: bridge.uid(), type: "console", level, timestamp: Date.now(),
              args: args.map(arg => bridge.safeSerialize(arg, "console")),
            });
          }
        } catch { /* Monitoring must never break application logging. */ }
        return result;
      } finally {
        capturing = false;
      }
    };
    try {
      console[level] = wrapped;
      restore.push(() => {
        if (console[level] === wrapped) console[level] = original;
      });
    } catch { /* Some hosts expose read-only methods. */ }
  }
  bridge.onDispose?.(() => {
    active = false;
    for (const undo of restore) undo();
    delete g[INSTALLED_KEY];
  });
}
