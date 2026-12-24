import { Comparison, Findings } from "./SocialFindings";
import { anonymousImageUrl } from "../../../../../../server/src/utils/socialImageUrl";
import { useEffect, useState } from "react";
import type { SeoSnapshot } from "../../../../redux/debugSlice/types";
import { request } from "./socialRequest";
import { SocialCard } from "./SocialCard";
import { card, field, platforms, validate, type Platform, type Row } from "./social";
import styles from "../components/SeoInspector.module.css";
import ui from "./SocialPreview.module.css";

const modes = ["Local Preview", "Production Readiness"];
function loopback(value: string) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}
async function readLocal(raw: string) {
  const url = new URL(raw);
  if (!loopback(raw) || !/^https?:$/.test(url.protocol) || url.username || url.password) throw Error();
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  const type = response.headers.get("content-type")?.split(";")[0] ?? "";
  if (!response.ok || !response.body || type !== "text/html") throw Error();
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1048576) {
      await reader.cancel();
      throw Error();
    }
    chunks.push(new Uint8Array(value));
  }
  return new Blob(chunks, { type });
}
export function SocialPreview({ snapshot }: { snapshot?: SeoSnapshot }) {
  const [mode, setMode] = useState(0);
  const [platform, setPlatform] = useState<Platform>("Telegram");

  const [opened, setOpened] = useState(false);
  const [retry, setRetry] = useState(0);
  const [savedHtml, setInitial] = useState<{ rows: Row[]; limited: boolean; route: string }>();
  const [loaded, setLoaded] = useState<{
    key: string;
    src: string;
    width: number;
    height: number;
    bytes: number;
  }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const local = snapshot?.rows ?? [];
  const page = field(local, "URL");
  const route = JSON.stringify([snapshot?.id, snapshot?.routeRevision, page]);
  const initial = savedHtml?.route === route ? savedHtml : undefined;
  const source = mode === 1 ? initial : undefined;
  const rows: Row[] = source?.rows ?? local;
  const preview = card(rows, platform);
  if (preview.image && page) {
    try {
      preview.image = anonymousImageUrl(preview.image, page).href;
    } catch {
      preview.image = "";
    }
  }
  const target = preview.image;
  const documentId = snapshot?.id;
  const key = JSON.stringify([route, target, retry]);
  const image = loaded?.key === key ? loaded : undefined;
  const src = image?.src;
  const problem = failure?.key === key ? failure.message : undefined;
  useEffect(() => {
    if (!opened || !target || image || problem) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        if (!/^https?:\/\//i.test(target) || /REDACTED/i.test(target))
          throw Error("Invalid or redacted image URL.");
        const localAsset = loopback(target);
        if (localAsset && (!documentId || !loopback(page) || new URL(page).origin !== new URL(target).origin))
          throw Error("Local images must belong to the inspected origin.");
        const data = await request(
          target,
          platform,
          true,
          localAsset ? documentId : undefined,
          controller.signal,
        );
        const messages: Record<string, string> = {
          agent: "Refresh the browser agent and reload the inspected page.",
          origin: "Image must match the current document’s same-origin social tags.",
          mime: "Expected PNG, JPEG, GIF, WebP or AVIF.",
          timeout: "Image request timed out.",
          network: "Request blocked or unreachable. Check CSP and redirects.",
          decode: "The browser could not decode this image.",
          size: "Image exceeds the transfer limit.",
          dimensions: "Image exceeds 16 megapixels.",
          http: "Image returned HTTP " + Number(data.status) + ". Check public access.",
        };
        if (
          typeof data.preview !== "string" ||
          !/^data:image\/(png|jpeg|webp|gif|avif);base64,/.test(data.preview)
        )
          throw Error(messages[data.error] || "Unsupported image format, dimensions or MIME type.");
        if (!controller.signal.aborted)
          setLoaded({ key, src: data.preview, width: data.width, height: data.height, bytes: data.bytes });
      } catch (e) {
        if (!controller.signal.aborted)
          setFailure({
            key,
            message: (e instanceof Error && e.message) || "Image unavailable. Check URL and access.",
          });
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [opened, target, image, problem, documentId, page, key, platform]);
  const findings = validate(
    rows,
    platform,
    source?.limited ?? !!snapshot?.limited,
    undefined,
    source ? local : undefined,
    image,
  );
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      setError("Cannot read HTML. Check CORS and size or paste the response below.");
    } finally {
      setBusy(false);
    }
  }
  async function parseInitial(html: string) {
    const { metadata } = await import("../../../../../../server/src/utils/socialMetadata");
    if (new TextEncoder().encode(html).length > 1048576) throw Error();
    const parsed = metadata(html);
    for (const row of parsed.rows) {
      if (/^(og:url|og:image|twitter:image)/.test(row.key))
        row.value = row.value.replace(/(https?:\/\/)[^/\s]*@/i, "$1");
    }
    setInitial({ ...parsed, route });
  }
  return (
    <details
      className={styles.section}
      data-social=""
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>
        <span className={styles.chevron} />
        Social Preview
      </summary>
      <div className={ui.body}>
        <div className={ui.bar}>
          {modes.map((label, i) => (
            <button
              key={label}
              disabled={busy}
              aria-pressed={mode === i}
              onClick={() => {
                setMode(i);
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={ui.bar}>
          {(Object.keys(platforms) as Platform[]).map((p) => (
            <button
              key={p}
              disabled={busy}
              aria-pressed={platform === p}
              onClick={() => {
                setPlatform(p);
                setError("");
              }}
            >
              {p}
            </button>
          ))}
        </div>
        {!snapshot && <span>Waiting for browser metadata.</span>}
        {mode === 1 && snapshot && (
          <>
            <span>
              {initial
                ? "Initial HTML · parsed without JavaScript"
                : "Rendered DOM only · initial HTML and crawler access unverified"}
            </span>
            {loopback(page) && (
              <button
                disabled={busy}
                onClick={() => void run(async () => parseInitial(await (await readLocal(page)).text()))}
              >
                Read without credentials · {page}
              </button>
            )}
            <details>
              <summary>Check original HTML manually</summary>
              <textarea
                aria-label="Original HTML"
                placeholder="Paste the document response, up to 1 MiB"
                maxLength={1048576}
                onChange={(e) => {
                  const html = e.target.value;
                  setInitial(undefined);
                  if (html) void run(() => parseInitial(html));
                }}
                disabled={busy}
              />
            </details>
            {initial && <Comparison a={local} b={initial.rows} title="DOM → HTML" />}
          </>
        )}
        {busy && <span role="status">Checking resources…</span>}
        {error && (
          <span className={styles.error} role="alert">
            {error}
          </span>
        )}
        {snapshot && (
          <SocialCard
            rows={rows}
            platform={platform}
            url={page}
            src={src}
            onError={() =>
              setFailure({ key, message: "Image decoding failed. Check file integrity and CSP." })
            }
            placeholder={
              problem ? (
                <div role="alert">
                  {problem} <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
                </div>
              ) : (
                <span role="status">Loading image…</span>
              )
            }
          />
        )}
        {image && src && (
          <span>
            {image.width} × {image.height} · {image.bytes} bytes · {(image.width / image.height).toFixed(2)}:1
          </span>
        )}
        {mode === 1 && snapshot && !initial && (
          <span>
            Live metadata · {snapshot.facts?.status || "status unknown"} ·{" "}
            {snapshot.facts?.redirects ?? "unknown"} redirects
          </span>
        )}
        <span>Simulation only · layout, crawler identity, acceptance and cached previews can differ.</span>
        <a href="/social-preview">Open Social Preview Checker ↗</a>
        {mode === 1 && snapshot && <Findings findings={findings} />}
      </div>
    </details>
  );
}
