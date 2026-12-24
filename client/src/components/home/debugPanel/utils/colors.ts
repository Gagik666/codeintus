import type { DebugEvent } from "../../../../redux/debugSlice/types";
import { formatArgs, getPathname } from "./formatters";

export function getMethodColor(method = "", isError = false): string {
  return (
    (
      {
        GET: isError ? "var(--error)" : "var(--info)",
        POST: isError ? "var(--error)" : "var(--success)",
        PUT: isError ? "var(--error)" : "var(--warning)",
        PATCH: isError ? "var(--error)" : "var(--purple)",
        DELETE: "var(--error)",
      } as Record<string, string>
    )[method.toUpperCase()] ?? "var(--muted)"
  );
}

export function getStatusColor(status?: number): string {
  if (!status) return "var(--muted)";
  if (status >= 200 && status < 300) return "var(--success)";
  if (status >= 400) return "var(--error)";
  return "var(--warning)";
}

export function getTitleColor(event: DebugEvent): string {
  if (event.type === "console") {
    if (event.level === "warn") return "var(--warning)";
    if (event.level === "error") return "var(--error)";
    return "var(--accent)";
  }
  if (event.type === "network") {
    return getMethodColor(
      event.method,
      event.state === "error" || (event.status != null && event.status >= 400),
    );
  }
  return "var(--accent)";
}

export function getTitle(event: DebugEvent): string {
  if (event.type === "console") return event.level.toUpperCase();
  if (event.type === "network") {
    const status = event.status ? ` (${event.status})`
      : event.transportState === "aborted" ? " aborted"
      : event.state === "error" ? " failed" : "";
    return `${event.method ?? "NET"}${status}`;
  }
  return "EVENT";
}

export function getPreview(event: DebugEvent): string {
  if (event.type === "console") return formatArgs(event.args).slice(0, 200);
  if (event.type === "network") {
    return getPathname(event.url);
  }
  return "";
}
