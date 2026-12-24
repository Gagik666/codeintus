import { useEffect, useState } from "react";
import { ensureEditorBearerToken } from "../../../../axios/editor/editorApi";
import styles from "../DebugPanel.module.css";

interface Session {
  available: boolean;
  connectedOrigins: string[];
  enabled: boolean;
  appOrigin: string;
  origins: string[];
  expiresAt: number;
}

async function session(change: Partial<Session> = {}): Promise<Session> {
  const token = await ensureEditorBearerToken();
  const response = await fetch("/api/cors/session", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(change),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw Error("Dashboard session expired. Refresh the dashboard.");
    throw Error(data?.message || "Proxy access denied. Use the local CodeIntus dashboard.");
  }
  if (!Array.isArray(data?.connectedOrigins))
    throw Error("Update the local CodeIntus server to manage the proxy.");
  return data;
}

export function CorsProxy() {
  const [current, setCurrent] = useState<Session>();
  const [appOrigin, setAppOrigin] = useState("");
  const [apis, setApis] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [statusError, setStatusError] = useState("");
  const connected = current?.connectedOrigins ?? [];
  const selected = current?.enabled ? current.appOrigin : appOrigin;
  const matches = connected.includes(selected);

  useEffect(() => {
    if (busy) return;
    let pending = false;
    let mounted = true;
    const refresh = () => {
      if (pending || document.hidden) return;
      pending = true;
      session()
        .then((data) => {
          if (!mounted) return;
          setCurrent(data);
          setStatusError("");
          if (!data.enabled && data.connectedOrigins.length === 1) {
            setAppOrigin((previous) => previous || data.connectedOrigins[0]);
          }
          if (data.enabled) {
            setAppOrigin(data.appOrigin);
            setApis(data.origins.join("\n"));
          }
        })
        .catch((err) => {
          if (!mounted) return;
          setCurrent(undefined);
          setStatusError(err instanceof Error ? err.message : "Could not check proxy status.");
        })
        .finally(() => {
          pending = false;
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 3000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [busy, open]);

  useEffect(() => {
    if (!current?.enabled) return;
    const timer = window.setTimeout(
      () => setCurrent({ ...current, enabled: false }),
      Math.max(0, current.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [current]);

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      setCurrent(
        await session(
          current?.enabled
            ? { enabled: false }
            : {
                enabled: true,
                appOrigin: appOrigin.trim(),
                origins: apis.trim().split(/[\s,]+/),
              },
        ),
      );
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update proxy");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.proxy} aria-label="CORS Proxy">
      <div className={styles.proxyBar}>
        <button
          type="button"
          role="switch"
          aria-label={current?.enabled ? "Disable CORS Proxy" : "Enable CORS Proxy"}
          aria-checked={!!current?.enabled}
          disabled={!current?.available || busy}
          onClick={() => (current?.enabled ? void toggle() : setOpen(true))}
        >
          <span aria-hidden="true" />
          CORS Proxy · {current?.enabled ? "On" : current ? "Off" : "Unknown"}
        </button>
        <span>
          {current?.available === false
            ? "Disabled by server policy"
            : current?.enabled
              ? matches
                ? current.appOrigin
                : "Waiting for the approved app"
              : "Local development only"}
        </span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Close" : "Settings"}
        </button>
      </div>
      {(statusError || error) && <p role="alert">{statusError || error}</p>}
      {open && (
        <>
          <p>
            All scripts on the approved app origin can call these APIs. Authorization headers pass through.
            Cookies are excluded. Check direct requests before release.
          </p>
          {current?.available === false && (
            <p>
              Proxy activation requires a local development session. Production servers and explicit opt-outs
              cannot enable it.
            </p>
          )}
          {current?.available && (
            <>
              <label>
                App origin
                <select
                  disabled={current.enabled || busy || !connected.length}
                  value={selected}
                  onChange={(e) => setAppOrigin(e.target.value)}
                >
                  <option value="">Choose a connected app</option>
                  {selected && !matches && <option value={selected}>{selected} (disconnected)</option>}
                  {connected.map((origin) => (
                    <option key={origin} value={origin}>
                      {origin}
                    </option>
                  ))}
                </select>
              </label>
              {!connected.length && (
                <p>Open the local app with its Runtime Agent connected to this project.</p>
              )}
              <label>
                Allowed API origins (one per line)
                <textarea
                  placeholder="https://api.example.com"
                  rows={2}
                  disabled={current.enabled || busy}
                  value={apis}
                  onChange={(e) => setApis(e.target.value)}
                />
              </label>
              {!current.enabled && (
                <button type="button" disabled={busy || !matches || !apis.trim()} onClick={toggle}>
                  Enable CORS Proxy
                </button>
              )}
              {current.enabled && <span> Expires at {new Date(current.expiresAt).toLocaleTimeString()}</span>}
            </>
          )}
        </>
      )}
    </section>
  );
}
