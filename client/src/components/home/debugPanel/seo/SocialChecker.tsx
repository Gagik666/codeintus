import { useState } from "react";
import { request } from "./socialRequest";
import { platforms, validate, type Platform, type Report } from "./social";
import { SocialCard } from "./SocialCard";
import { Comparison, Findings } from "./SocialFindings";
import css from "./SocialChecker.module.css";

function Diagnostics({ report }: { report: Report }) {
  const image = report.image && report.image !== "unavailable" ? report.image : undefined;
  return (
    <section className={css.panel}>
      <h2>Delivery</h2>
      <dl>
        {[report.standard, report.crawler, image].map((resource, i) => {
          const label = ["Browser", "Crawler", "Image"][i];
          const ok = resource?.chain.at(-1) === 200;
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={ok ? css.ok : css.warn}>
                {resource
                  ? resource.chain.join(" → ") + " · " + resource.type
                  : report.failures?.[label] || "Unavailable"}
              </dd>
            </div>
          );
        })}
        <div>
          <dt>Transport</dt>
          <dd>
            {report.crawler?.url.startsWith("https:")
              ? "HTTPS · TLS verified"
              : report.crawler
                ? "HTTP"
                : "Unverified"}
          </dd>
        </div>
        <div>
          <dt>robots.txt</dt>
          <dd>{report.robots}</dd>
        </div>
        {image && (
          <div>
            <dt>Image file</dt>
            <dd>
              {image.width && image.height ? image.width + " × " + image.height + " · " : ""}
              {(image.bytes / 1024).toFixed(1)} KiB
            </dd>
          </div>
        )}
      </dl>
      <details>
        <summary>Request details</summary>
        <p>{report.agent}</p>
        {[report.standard, report.crawler, image].map(
          (r, i) =>
            r && (
              <p key={i}>
                {["Browser", "Crawler", "Image"][i]} · {r.hops?.join(" → ") || r.url}
              </p>
            ),
        )}
        {image && (
          <p>
            {image.format} · robots.txt {image.robots}
          </p>
        )}
      </details>
      {report.crawler?.valid && (
        <details>
          <summary>HTML metadata · {report.crawler.rows.length}</summary>
          {report.crawler.rows.map((r, i) => (
            <p key={i}>
              <b>
                {r.key} {r.outside ? "(body)" : ""}
              </b>
              <br />
              {r.value || "Empty"}
            </p>
          ))}
        </details>
      )}
      {report.standard?.valid && report.crawler?.valid && (
        <Comparison a={report.standard.rows} b={report.crawler.rows} title="Browser → crawler" />
      )}
    </section>
  );
}

export function SocialChecker({ standalone = false }: { standalone?: boolean }) {
  const [url, setUrl] = useState("");
  const [checked, setChecked] = useState("");
  const [platform, setPlatform] = useState<Platform>("Telegram");
  const [cache, setCache] = useState<Partial<Record<Platform, Report>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compact, setCompact] = useState(false);
  const [failed, setFailed] = useState(false);
  const report = cache[platform];
  const page = report?.crawler;
  const image = report?.image && report.image !== "unavailable" ? report.image : undefined;
  const findings = report ? validate(page?.rows ?? [], platform, !!page?.limited, report) : [];
  async function check(target: string, next: Platform, refresh: boolean) {
    setPlatform(next);
    setError("");
    setFailed(false);
    if (!refresh && (!target || cache[next])) return;
    if (refresh) {
      setCache({});
      setChecked(target);
    }
    setBusy(true);
    try {
      const data: Report = await request(target, next);
      setCache((prev) => ({ ...prev, [next]: data }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check this page.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={css.screen}>
      <header>
        <strong><img src="/assets/codeintus.webp" alt="" width="28" height="28" />CodeIntus</strong>
        <span>/</span> Social Preview Checker
        {!standalone && <a href="/">← Workspace</a>}
      </header>
      <main>
        <h1>Social Preview Checker</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void check(url.trim(), platform, true);
          }}
        >
          <input
            required
            type="url"
            pattern="https?://.+"
            aria-label="Public page URL"
            placeholder="https://example.com/article"
            autoComplete="off"
            disabled={busy}
            value={url}
            maxLength={2048}
            onChange={(e) => {
              setUrl(e.target.value);
              setCache({});
              setChecked("");
              setError("");
            }}
          />
          <button disabled={busy}>{busy ? "Checking…" : "Check URL"}</button>
        </form>
        <nav aria-label="Social platform">
          {(Object.keys(platforms) as Platform[]).map((name) => (
            <button
              key={name}
              disabled={busy}
              aria-pressed={platform === name}
              onClick={() => void check(checked, name, false)}
            >
              {name}
            </button>
          ))}
        </nav>
        {busy && <p role="status">Checking HTML, crawler access and images for {platform}…</p>}
        {error && (
          <p role="alert" className={css.warn}>
            {error}
          </p>
        )}
        {!busy && !error && !report && (
          <div className={css.empty}>Enter a public HTTP or HTTPS page to inspect its link preview.</div>
        )}
        {report && (
          <div className={css.grid}>
            <div>
              <section className={css.panel}>
                <h2>
                  {platform} preview{" "}
                  {platform === "Telegram" && image?.preview && (
                    <button aria-pressed={compact} onClick={() => setCompact(!compact)}>
                      {compact ? "Large image" : "Small image"}
                    </button>
                  )}
                </h2>
                <div className={css.stage}>
                  {page?.valid ? (
                    <SocialCard
                      rows={page.rows}
                      platform={platform}
                      url={page.url}
                      compact={platform === "Telegram" && compact}
                      src={failed ? undefined : image?.preview}
                      onError={() => setFailed(true)}
                      placeholder={
                        failed ? "Image decode failed" : report.failures?.Image || "Image unavailable"
                      }
                    />
                  ) : (
                    <span className={css.warn}>
                      {report.failures?.Crawler || "No usable HTML received from the crawler request."}
                    </span>
                  )}
                </div>
                <footer>Independent simulation · Actual layouts and cached previews may differ.</footer>
              </section>
            </div>
            <aside>
              <Diagnostics report={report} />
              <section className={css.panel}>
                <Findings key={platform} findings={findings} />
              </section>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
