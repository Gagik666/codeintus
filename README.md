<img src="https://raw.githubusercontent.com/Gagik666/codeintus/master/client/public/assets/codeintus.webp" alt="CodeIntus logo" width="96" height="96">

# CodeIntus

**CodeIntus — Understand your code from within.**

![Status: Beta](https://img.shields.io/badge/status-Beta-7950d6)
![Tested on Node.js 24](https://img.shields.io/badge/tested%20on-Node.js%2024-21734a)
[![MIT license](https://img.shields.io/badge/license-MIT-2563eb)](https://opensource.org/license/mit)

CodeIntus is a local JavaScript debugging dashboard for web, Next.js and React Native apps. See which requests ran in the browser and which ran on the server, then check the console for the error and stack trace behind a failed request.

> **CodeIntus is currently in Beta. Features are actively being tested and refined. Bugs and breaking changes may occur.**

![Network Inspector showing example requests in the CodeIntus dashboard](https://raw.githubusercontent.com/Gagik666/codeintus/master/assets/network.png)

## What you can inspect

| Tool | What to look for |
| --- | --- |
| Network Inspector | Request status, duration, headers and captured bodies. Filter Next.js traffic by client or server. |
| Console Inspector | Logs from `console.debug` through `console.error`, including error causes and stacks when available. |
| SEO Inspector | Audit the rendered page for title, description, canonical URL and social metadata. |
| Project explorer | Preview files and follow dependencies in the project graph. |

## Install from source

From the root of a CodeIntus checkout, use Node.js 24 with npm, TypeScript 5.9 (`tsc` on your PATH), Rust with Cargo and a native linker. Build on the machine where you plan to run CodeIntus. These steps were tested on macOS.

```sh
npm ci
npm ci --prefix client
npm ci --prefix server
npm run build
npm link
```

`npm link` makes the local build available as the `codeintus` command through your npm global bin directory.

## Quick start

1. Open a terminal in **the app you want to debug** and run the following command.

   ```sh
   codeintus .
   ```

2. Open the local URL printed by the CLI if the dashboard doesn't open automatically. The default port is `3333`. Set `PORT` to choose another.
3. For a supported app entry point, choose **Add Agent → Runtime Debug Agent → Install Selected**. This edits project files. Review the diff, restart your development server and reload the app.
4. Open **Debug**, select **Network** or **Console**, then reproduce the problem in your app.

To disconnect the instrumentation, use **Remove agent or skills**, select **Runtime Debug Agent**, click **Remove Selected** and restart the app.

## Runtime compatibility

CodeIntus uses connected agent metadata to identify the platform and show available inspectors. A mobile browser counts as Web. In Next.js, connect the browser to enable SEO even when the server is already connected.

| Connected runtime | Network | Console | SEO |
| --- | --- | --- | --- |
| Web | Client | Client | Yes |
| Next.js (browser + Node.js) | Client and server | Client and server | Browser only |
| React Native on iOS | Client | Client | No |
| React Native on Android | Client | Client | No |
| Node.js with a server agent | Server | Server | No |

The table describes inspector availability with an active agent. React Native checks used simulated runtimes. Standalone Node.js needs a server integration. The Next.js server inspector targets the Node.js runtime, excluding Edge.

## Debugging examples

**Find a missing Next.js request.** Open **Network**, switch to **Server** and reload the page. Check the status and response of a server-side fetch. Switch to **Client** and repeat the action to see which calls the browser makes.

**Trace an exception.** In **Console**, select the runtime that logged the error. Expand the entry to inspect the stack and any captured cause. Use the file preview to check the relevant source.

[View the Console Inspector screenshot with sample logs](https://raw.githubusercontent.com/Gagik666/codeintus/master/assets/console.png)

## Local development and privacy

- Keep the dashboard on loopback. Captures are bounded and sensitive fields are redacted, but logs and payloads can still contain secrets. Review them before sharing.
- The [CORS Proxy](https://github.com/Gagik666/codeintus/blob/master/docs/cors-proxy.md) is off by default. Use it only with trusted public HTTPS origins during development. Authorization headers may be forwarded.
- The [SEO Audit](https://github.com/Gagik666/codeintus/blob/master/docs/seo-audit/README.md) evaluates evidence from the page. It cannot predict rankings.

## About CodeIntus

English **code** and Latin **intus** (“inside” or “within”) form a modern bilingual name meaning **“Inside the Code.”** It isn't a literal Latin phrase. The goal is to help developers and AI agents understand how source files, requests and runtime errors relate.

[Report an issue](https://github.com/Gagik666/codeintus/issues) · [MIT license](https://opensource.org/license/mit)
