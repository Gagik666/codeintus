<img src="https://raw.githubusercontent.com/Gagik666/codeintus/master/client/public/assets/codeintus.webp" alt="CodeIntus logo" width="96" height="96">

# CodeIntus

**CodeIntus — Understand your code from within.**

![Status: Beta](https://img.shields.io/badge/status-Beta-7950d6)
![Tested on Node.js 24](https://img.shields.io/badge/tested%20on-Node.js%2024-21734a)
[![MIT license](https://img.shields.io/badge/license-MIT-2563eb)](https://opensource.org/license/mit)

CodeIntus brings network requests, console output, page metadata and source code into one local dashboard. For a Next.js request that fails during rendering, you can check which runtime sent it, inspect the response and follow the call back into the project.

> **CodeIntus is currently in Beta.** The release target is `1.0.6-beta.1`. Features are still being tested. Bugs and breaking changes may occur.

[Product Demo](#product-demo) · [Quick start](#quick-start) · [Inspectors](#inspectors) · [AI integrations](#ai-integrations) · [Compatibility](#compatibility) · [Contributing](https://github.com/Gagik666/codeintus/blob/master/CONTRIBUTING.md)

## Product Demo

https://github.com/user-attachments/assets/a45a1797-62bf-4d24-b789-09e9d21d0eeb

<details>
<summary>Preview the 44-second demo as a still image</summary>

![CodeIntus product demo](https://raw.githubusercontent.com/Gagik666/codeintus/master/assets/product-demo.png)

</details>

## Quick start

### 1. Install CodeIntus

Use **Node.js 22.12 or later**. Node.js 24 is recommended. Check the [platform table](#compatibility) before installing.

**After this Beta is published**, install the exact version with `npm install --global codeintus@1.0.6-beta.1`. To try a reviewed CI tarball before publication, run `npm install --global ./codeintus-1.0.6-beta.1.tgz` from its download directory. The package uses a precompiled Rust Core. No Rust, Cargo, compiler or installation script is needed when the matching addon is present.

**Building from source** requires Git, npm, Rust with Cargo and a native C toolchain. The server lockfile supplies TypeScript. Build on the machine where you will run CodeIntus.

```bash
git clone https://github.com/Gagik666/codeintus.git
cd codeintus
npm ci
npm ci --prefix client
npm ci --prefix server
npm run build
npm link
```

`npm link` makes the local build available as `codeintus` through npm’s global bin directory. To skip linking, run `node bin/cli.js /path/to/project` from the built checkout.

### 2. Open your project

In the application directory, run `codeintus .`. Open the URL printed by the CLI if the dashboard does not open automatically. The CLI tries port `3333` first and finds a free port if needed. To request another port, run `PORT=4444 codeintus .` in a POSIX shell. In PowerShell, set `$env:PORT = "4444"` before running `codeintus .`. Set `CODEINTUS_NO_OPEN=1` for a headless session.

You can browse files and inspect the project graph without instrumenting the app. Indexing starts when the project opens.

### 3. Connect a development runtime

1. Start with a clean working tree in the target app. Choose **+ Add Agent → Runtime Debug Agent → Install Selected**. This writes files and can edit entry points.
2. Review the diff, restart the app’s development server and reload the app.
3. Open **Debug**, choose an inspector and reproduce the behavior you want to investigate.

To disconnect, choose **Remove agent or skills → Runtime Debug Agent → Remove Selected**, review the changes and restart the app.

## Inspectors

### Network Inspector

Filter by method or runtime, then expand a request to inspect its status, duration, headers and captured bodies. In Next.js, check **Server** for requests made during rendering and **Client** for calls triggered in the browser. You can generate TypeScript interfaces from captured JSON.

![Network Inspector with a catalog request expanded to show its JSON response](https://raw.githubusercontent.com/Gagik666/codeintus/master/assets/network.png)

**CORS Proxy** is off by default. For a browser app you control, you can temporarily forward eligible fetch and XHR requests to approved public HTTPS origins. A failed request may already have reached the API. Check before retrying a write. See [proxy setup and limits](https://github.com/Gagik666/codeintus/blob/master/docs/cors-proxy.md).

### Console Inspector

Search logs across connected runtimes, filter by level and expand values. For an exception, look for the captured stack and cause, then open the relevant source in the read-only viewer.

![Console Inspector with an expanded product object and a discount warning](https://raw.githubusercontent.com/Gagik666/codeintus/master/assets/console.png)

### SEO Inspector

Connect a browser agent to audit the rendered page locally. Check the title, description, canonical URL, robots directives, headings, image alternatives and social metadata. Expand a finding to see the evidence. **Not Verified** means the available evidence could not settle the check.

![SEO Inspector showing missing Open Graph artwork and conflicting robots directives for a sample catalog](https://raw.githubusercontent.com/Gagik666/codeintus/master/docs/seo-audit/desktop-1280.png)

The [local SEO audit](https://github.com/Gagik666/codeintus/blob/master/docs/seo-audit/README.md) also accepts supplied deployment evidence. It cannot predict rankings. To inspect a public URL without opening a project, run `codeintus --social-preview`. The [Social Preview Checker](https://github.com/Gagik666/codeintus/blob/master/docs/seo-audit/social-preview.md) makes outbound requests when you run a check.

## Explore the source

The **Rust Core** scans the project, watches for changes and provides local SQLite storage. The indexing pipeline parses source and connects files, symbols, imports and references. Use the explorer for a read-only preview or the project graph to follow dependencies.

The **knowledge layer** uses that index to find relevant definitions and source ranges. For example, ask where a checkout request starts, which module sends it and where the response updates state. Check the returned paths and line ranges against the indexed revision.

## AI integrations

Open **+ Add Agent** or **+ AI Skills** to install a project Skill for Codex, Claude Code, Cursor, Kiro or Antigravity. Skills are independent of the Runtime Debug Agent.

- **Antigravity** can use native Model Context Protocol (MCP) tools through a local stdio server.
- **REST** access supports scoped credentials or explicitly enabled tokenless, read-only navigation. Tokenless access lets other local processes query the project.

Keep CodeIntus running and verify access from the host. See [Skill installation](https://github.com/Gagik666/codeintus/blob/master/docs/skills/installation.md) and [MCP setup](https://github.com/Gagik666/codeintus/blob/master/docs/skills/mcp-antigravity.md).

## Compatibility

The loader selects the OS and CPU of the **running Node.js process**. Linux uses separate builds for glibc and musl. A source build produces one target. The release workflow combines eight builds into one npm tarball and installs that same artifact on each target.

| Platform | CPU | Packed runtime status for this Beta |
| --- | --- | --- |
| macOS | ARM64 | Verified locally on Apple silicon |
| macOS | x64 | Pending Intel runner |
| Linux, glibc | x64, ARM64 | Pending Ubuntu 22.04 runners |
| Linux, musl | x64, ARM64 | Pending Alpine containers on native runners |
| Windows, MSVC | x64, ARM64 | Pending native runners, ARM64 experimental |

The local package passed with npm on Node.js 22.12.0, 22.22.2, 24.22.1 and 26.13.0. pnpm 10 and Bun 1.5 were also tested as package managers with Node.js 24 running the CLI. Running the CLI directly under the Bun runtime is unverified. Other operating systems, 32-bit CPUs and other Linux C libraries have no packaged target.

**If startup fails**, run `node -p "process.platform + ' ' + process.arch + ' ' + process.version"`. Check that the package includes `native/prebuilds/<target>/codeintus_core.node` for that runtime. On Linux the loader needs readable `/proc/self/maps` or Node diagnostic reports. Reinstall the complete artifact if an addon is missing or damaged. For a checkout, run `npm run build` and `npm run verify:core`. See the [native build guide](https://github.com/Gagik666/codeintus/blob/master/CONTRIBUTING.md#native-distribution) for platform limits and verification.

| Connected app runtime | Network and Console | Local SEO audit |
| --- | --- | --- |
| Web browser | Client | Yes |
| Next.js development, browser and Node.js | Client and server | Browser only |
| React Native / Expo on iOS or Android | Client | No |
| Node.js with a server integration | Server | No |

The table describes implemented agent capabilities. React Native checks used simulated runtimes. Physical devices and emulators are unverified and must be able to reach the local server. A mobile browser counts as Web. The Next.js server agent requires the Node.js runtime and excludes Edge. Standalone Node.js requires a separate integration.

## Privacy and development

The dashboard binds to `127.0.0.1`. Captures are bounded and sensitive fields are redacted, but payloads, logs and source excerpts can still contain private data. Review them before sharing. Use trusted development credentials, limit proxy destinations and review what your AI host sends to its provider.

[Source](https://github.com/Gagik666/codeintus) · [Architecture](https://github.com/Gagik666/codeintus/blob/master/PROJECT_STRUCTURE.md) · [Report an issue](https://github.com/Gagik666/codeintus/issues) · [MIT license](https://opensource.org/license/mit)
