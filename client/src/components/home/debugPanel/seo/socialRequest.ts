import { ensureEditorBearerToken } from "../../../../axios/editor/editorApi";
import type { Platform } from "./social";

export async function request(
  url: string,
  platform: Platform,
  imageOnly = false,
  documentId?: string,
  signal?: AbortSignal,
) {
  const token = await ensureEditorBearerToken();
  const response = await fetch("/api/social", {
    method: "POST",
    redirect: "error",
    signal: signal ?? AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ url, platform, imageOnly, documentId }),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const hint =
      response.status === 429
        ? "Too many checks. Retry shortly."
        : [401, 403].includes(response.status)
          ? "Refresh your dashboard session."
          : detail?.message || "Check the public URL and restart the updated CodeIntus server.";
    throw Error("HTTP " + response.status + " · " + hint);
  }
  return response.json();
}
