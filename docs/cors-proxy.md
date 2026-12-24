# CORS Proxy and Network Inspector failures

## Start a local session

Use this workaround only with a trusted app, trusted development credentials and APIs you have permission to call. A failed browser request may already have changed data upstream. Check the API before repeating a write.

1. Run `codeintus .` in the project and open the local dashboard. Each session starts with forwarding disabled.
2. Open the local app with the Runtime Agent connected to this project. Agents that already handle the `cors_proxy` control message need no code update. If the agent predates that feature or still targets another server port or project ID, refresh it through the dashboard.
3. In **Network**, click **CORS Proxy**. A single connected app is selected automatically. If several are connected, verify the selected origin, including its port. Enter one to twenty public HTTPS API origins, one per line, such as `https://api.example.org`. Approval covers all paths and supported methods on each listed origin.
4. Choose **Enable CORS Proxy**. Once the agent receives the configuration, issue a safe GET and verify the **Proxy** badge. Earlier requests are never replayed. The switch shows server state. Other visible dashboards refresh every three seconds and on focus.
5. Click the switch again to revoke approval immediately. To change origins, disable first and confirm the new list. Test the direct browser path before release and configure production CORS on the API itself.

Closing the dashboard alone leaves the session active. The server clears it on disable, successful agent removal through the dashboard, restart or expiry after at most 30 minutes. Revocation aborts current proxy connections. It cannot undo upstream writes.

## Findings and design

The existing fetch interceptor sent pending and rejected events. XHR emitted separate error, timeout and abort events, with no message on ordinary error and no final event on a synchronous send exception. The WebSocket bridge batches and coalesces events by ID. The hub forwards live events to project viewers and separately retains bounded runtime evidence. The viewer and Redux accepted statusless events. The title and color depended on HTTP status, and expanded rows omitted the error. A failed request could look pending. The timeline also has filters, a 500-event cap and no general replay for late viewers.

The inspector now labels failed and aborted requests independently of HTTP status. A cross-origin opaque XHR failure or a generic browser fetch rejection can suggest CORS. Confirmation requires an explicit CORS diagnostic. Chromium normally hides that detail from page JavaScript. Check DevTools for the precise policy or failed OPTIONS exchange. Offline, same-origin, abort and timeout cases are excluded from the heuristic. See [MDN's CORS guide](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS).

The existing dashboard session authenticates configuration at `POST /api/cors/session`. The current project's `/agent` WebSocket delivers temporary per-connection credentials and origins to matching browser agents. The dashboard token stays separate. No proxy credential goes into the injected files, request URL, Redux or inspector events. The existing `/debug` stream carries sanitized metadata. The file watcher is unchanged.

Fetch chooses the route before dispatch. Asynchronous XHR does so at open, preserving the native object, event handlers, response types and timeout. The agent keeps the original URL for inspection. The browser sends the original method and body to `/api/cors/forward` with private control headers. The handler runs before global CORS and JSON parsing. Browser preflight terminates locally. An explicit application OPTIONS still reaches the API. The server streams bytes in both directions. No fallback request, diagnostic probe or automatic retry runs after a failure.

## Security and compatibility

- Only the local project CLI or a development server offers activation. Explicit production mode and `CODEINTUS_CORS_PROXY=0` disable it. The server reads this policy before loading project dotenv files. The standalone social checker has no proxy routes. Configuration also requires an approved dashboard origin, loopback Host and peer, and the existing unexpired bearer credential. The forwarder checks the app Origin, Host, peer, current session token and exact destination independently. Browser CORS permission is limited to that app origin.
- Trust the workstation and every script on the approved app origin, including service workers. The approval applies to matching project tabs. Browser Origin checks do not authenticate hostile native processes on the workstation. Do not expose the server through a tunnel, port forward or shared reverse proxy.
- Destinations use HTTPS on port 443. Wildcards, embedded credentials, local and private hosts, non-public DNS answers and mixed public/private answer sets are rejected. Every outbound connection resolves again and pins a checked address, retaining hostname verification and certificate validation. Redirects are blocked and never followed. The design follows [OWASP SSRF prevention guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
- GET, HEAD, POST, PUT, PATCH, DELETE and OPTIONS support repeated query keys, JSON, text, multipart forms and binary payloads. Native FormData generates its boundary. Fetch Request objects with a body are buffered as a Blob before loopback upload. Large bodies have a memory cost. Streaming uploads requiring HTTP/2 are unsupported. The limit is 16 concurrent transfers with a 60-second deadline. Browser cancellation can end a transfer earlier.
- Explicit Authorization and X-API-Key pass through, subject to existing inspector redaction. The header lists in `server/src/routes/corsProxy.ts` also cover common content, conditional, range, idempotency and request ID headers. Other custom headers can fail preflight. Host, Origin, proxy controls and cookies are excluded upstream. Set-Cookie, upstream CORS headers, redirects and hop-by-hop headers are excluded downstream.
- Fetch uses omitted browser credentials on the local hop. Credentialed XHR may send local cookies to loopback, which the server drops. The browser cannot transfer the API's cookie jar to the local endpoint. Cookie sessions, HTTP authentication challenges and client certificates are not reproduced. Use a development bearer credential where appropriate. Never enter credentials into the origin fields.
- Proxied API responses preserve HTTP status including API errors. Proxy-generated failures carry a short error header and an HTTP error status, so fetch may resolve with a non-OK response and XHR may fire load. A connection failure after headers can still interrupt the body. The native response URL points to loopback. Browser CSP, local network permissions and application service workers still apply.
- The hooks work in browser-side React, Vite, CRA, Webpack and Next.js client code using the installed agent. Axios browser adapters reuse fetch or XHR. The existing installer handles import injection, HTML fallback and Next.js client boundaries. Managed Next.js upgrades now refresh the two interceptors under the existing ownership checks. Next.js server calls, React Native, workers without the browser bridge, synchronous XHR, XHR URL credentials, no-cors and same-origin fetch modes stay direct. Frameworks other than the fixtures below were assessed by code inspection.

## Verification

Run `npm run test:cors` with Playwright, Google Chrome, OpenSSL and the workspace dependencies installed. The test builds the agent and server and bundles the actual React panel. It uses temporary loopback listeners, the installer, a real WebSocket hub, real Chromium CORS enforcement and a TLS echo server. Only the test process substitutes DNS results and final socket routing for the example API, checks the selected pinned address and trusts the fixture certificate. It does not disable browser security or TLS verification. It does not exercise a live public provider.

| Check | Result |
| --- | --- |
| Agent and server TypeScript builds, client TypeScript and Vite build | Passed. Vite reported a chunk size warning |
| Chrome 159.0.8154.108 integration | Passed. Blocked POST, failed PUT preflight, same-origin failure, synchronous XHR failure, seven methods, preserved status, query and bodies, credential boundaries, proxy and transport errors, cancellation, timeout, redirects, duplicate prevention, invalid tokens, mixed DNS, rejected destinations, production gate, automatic app detection, repeated approvals, token rotation, expiration, revoke during POST, direct mode and installer cleanup |
| Agent, rendering, batch protocol and redaction scripts | 14, 42, 7 and 7 checks passed respectively |
| WebSocket routing, agent integrations and runtime phase 1 | Passed, including Axios deduplication and installer resolution |
| Next.js development fixture in Chrome | Passed for browser and server inspection and removal. Proxy forwarding was exercised separately with the Vite HTML fallback |

## Files touched for this feature

- Agent changes in `codeIntusAgent/shared.ts`, `codeIntusAgent/interceptors/fetchInterceptor.ts` and `codeIntusAgent/interceptors/xhrInterceptor.ts`.
- Server changes in `bin/cli.js`, `server/src/index.ts`, `server/src/routes/agent.route.ts`, `server/src/utils/agent/agentInstaller.ts` and `server/src/utils/agent/debugHub.ts`. New route in `server/src/routes/corsProxy.ts`.
- Client changes in `client/src/redux/debugSlice/types.ts` and, under `client/src/components/home/debugPanel/`, `DebugPanel.tsx`, `DebugPanel.module.css`, `utils/colors.ts`, `components/TimelineItem/TimelineItem.tsx` and `components/NetworkExpanded/NetworkExpanded.tsx`. New control in `components/CorsProxy.tsx`.
- New browser suite in `scripts/test-cors-proxy.cjs`, script registration in `package.json`, link in `README.md` and this report in `docs/cors-proxy.md`.
