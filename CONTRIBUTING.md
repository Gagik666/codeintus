# Contributing to CodeIntus

Start with a small example that reproduces the issue. Include the build host, Node.js version, app framework, connected runtime and expected behavior. Use synthetic requests and logs. Leave private repositories, credentials, local paths and diagnostic exports out of issues and pull requests.

## Build a checkout

Use Git, Node.js 24 with npm, and Rust with Cargo and a native linker. On macOS, the Xcode Command Line Tools provide the linker. The verified host is Apple silicon running macOS. See [compatibility](README.md#compatibility) before using a binary built elsewhere.

```bash
git clone https://github.com/Gagik666/codeintus.git
cd codeintus
node --version
cargo --version
npm ci
npm ci --prefix client
npm ci --prefix server
npm run build
```

The three npm projects have separate lockfiles. The root build uses TypeScript from the server installation and runs `build:core`, `build:agent`, `build:server`, `build:client` and `verify:core` in order. The last step loads the packaged native addon and runs a scan. The runtime floor is Node.js 22.12. The locked `image-size` requires Node 22 and the CommonJS server loads ESM dependencies.

## Run and develop

From the repository root, choose the workflow you need.

| Goal | Command | What to expect |
| --- | --- | --- |
| Try the compiled CLI | `node bin/cli.js .` | Opens the checkout as the inspected project. Replace `.` with another directory to inspect a sample app. |
| Work on the dashboard and API | `npm run dev` | Checks the native addon and starts Vite and the TypeScript server together. |
| Develop against a sample app | `node bin/cli.js /path/to/project --dev` | Starts the development servers with the selected project as the target. |
| Run the compiled server directly | `npm start` | Serves the built dashboard without the CLI’s automatic port selection or browser launch. |
| Use the CLI from another directory | `npm link` | Links this checkout into npm’s global bin directory. Run `codeintus .` in the sample app. |

Vite defaults to port `5173` and proxies `/api`, `/ws` and `/debug` to port `3333`. Keep that backend port free when using the development proxy. For the built CLI, `PORT=4444 codeintus .` requests another port. Use the URL the CLI prints.

After editing the runtime agent, run `npm run build:agent`, refresh the installation in a disposable app and restart its development server. Check the target diff after installation and removal. A linked CLI still reads the compiled output.

## Architecture

```text
codeintus/
├── bin/cli.js                 CLI, project selection and startup
├── native/loader.cjs         Node-API target selection and loading
├── native/codeintus-core/     Rust scanner, watcher and SQLite storage
├── codeIntusAgent/            Client interceptors and Node.js server agent
├── server/src/
│   ├── routes/                Project, agent, proxy and social APIs
│   ├── native/                TypeScript interface to the native addon
│   ├── utils/                 Debug relay, file watching, indexing and security
│   ├── skills/                Skill installation, access control and queries
│   └── mcp/                   Local stdio tools and host registration
├── client/src/                React dashboard, inspector UI and Redux state
├── scripts/                   Build tools, tests and synthetic fixtures
├── assets/                    README screenshots
└── docs/                      Feature guides and SEO examples
```

The [project map](PROJECT_STRUCTURE.md) traces each feature to its implementation. The Runtime Debug Agent instruments the target app. Skills and MCP query the local index independently. The [CORS Proxy](docs/cors-proxy.md) forwards selected browser requests only after explicit session approval.

Use **CodeIntus** in prose, `codeintus` for the package and CLI, `codeIntus` in camelCase identifiers and `CODEINTUS_` for environment variables.

### WebSocket contracts

The following paths use the dashboard server’s port. The agent includes project and runtime metadata when connecting.

| Path | Peers | Messages |
| --- | --- | --- |
| `/agent` | Target runtime ↔ debug hub | Runtime events, negotiated batches and controls such as proxy configuration and SEO image requests |
| `/debug` | Debug hub ↔ dashboard | Relayed events, batches and runtime metadata |
| `/ws` | Project watcher → dashboard | `connected`, `tree_patch`, `tree_resync`, `tree_changed` and `file_changed` with a path |

The bridge can send individual events or an `event_batch` envelope. Control messages use `protocol_control`. These are distinct from the event’s `type`. For example, this is a single client event using the dashboard’s actual type.

```typescript
import type { NetworkEvent } from "./client/src/redux/debugSlice/types";

const request: NetworkEvent = {
  id: "catalog-1",
  type: "network",
  runtime: "client",
  transport: "fetch",
  method: "GET",
  url: "https://example.org/catalog",
  state: "success",
  status: 200,
  duration: 42,
  timestamp: Date.now(),
};
```

| Event | Contract |
| --- | --- |
| `network` | Client transports include `fetch`, `xhr`, `axios` and `websocket`. The server observes `undici`, `http` and `https`. Main state is `pending`, `success` or `error`. Optional `transportState` can also report `aborted`. |
| `console` | Levels are `debug`, `log`, `info`, `warn` and `error`. Arguments are an array of serialized values. |
| `error` | The agent and hub handle uncaught exceptions, unhandled rejections and React Native global errors separately from `console.error`. |
| `seo` | The browser sends a bounded page snapshot. Redux keeps SEO snapshots separate from the 500-event timeline. |

The dashboard suppresses legacy `redux.action`, `redux.state_diff` and `redux.snapshot` events. When changing the protocol, check [agent serialization](codeIntusAgent/shared.ts), [hub validation](server/src/utils/agent/debugHub.ts), [socket decoding](client/src/hooks/useDebugSocket.ts) and [Redux types](client/src/redux/debugSlice/types.ts) together.

## Select focused checks

Run from the root after building. Some integration tests open temporary loopback listeners.

| Area | Command |
| --- | --- |
| Native addon | `npm run verify:core` |
| Rust unit tests | `cargo test --manifest-path native/codeintus-core/Cargo.toml` |
| Agent protocol | `node scripts/test-batch-protocol.mjs` |
| Server capture | `node scripts/test-server-inspector.mjs` |
| Local SEO rules | `node scripts/test-seo-audit.cjs` |
| CORS forwarding | `npm run test:cors` (requires Playwright, Google Chrome and OpenSSL) |
| Knowledge layer | `node scripts/test-knowledge-layer.js` |
| Skills and MCP | `npm run test:skills` and `node scripts/test-mcp-navigation.cjs` |
| Client type checking and bundling | `npm run build --prefix client` |
| Lint | `npm run lint --prefix client` and `npm run lint --prefix server` |

Use `npm run test:core` for broad changes spanning the native core and indexer. It runs multiple integration suites, including UI checks. Before submitting, run `git diff --check` and review untracked files.

## Package and Beta releases

The [Beta release policy](AGENTS.md#beta-release-policy) applies until the owner explicitly approves a stable release. The current target is **`codeintus@1.0.6-beta.1`**.

1. Before choosing any future version, check `npm view codeintus versions dist-tags --json`. Verify any registry error before assuming a name or version is free. Increment the Beta number for the same target. Start a new unreleased target at `-beta.1`.
2. Keep `package.json`, the root `package-lock.json` and the fallback in `server/src/skills/skillGenerator.ts` synchronized. Retain `publishConfig.tag` as `beta`, the README badge and the Beta notice.
3. Run the [native distribution workflow](#native-distribution) for the reviewed commit. Require all eight runtime jobs to pass, verify the checksum and inspect the packaged README and public links. A local host-only build cannot qualify for this release.
4. Follow the [protected npm release guide](RELEASING.md) for first registration, manual approval and subsequent OIDC releases. Never assign a Beta to `latest`.

### Expected package contents

A clean macOS ARM64 pack listed 144 files. The complete tarball adds seven foreign addons. Dashboard chunk names and counts can vary.

| Path | Local files | Purpose |
| --- | ---: | --- |
| `bin/cli.js` | 1 | CLI entry point |
| `server/dist/` | 113 | Compiled API, native adapter, Skills, MCP and social server |
| `native/loader.cjs` | 1 | Exact platform selection |
| `native/prebuilds/<target>/codeintus_core.node` | 1 | One local build or eight release builds |
| `client/dist/` | 15 | Dashboard HTML, scripts, styles and icons |
| `client/public/assets/codeintus.webp` | 1 | Logo |
| `codeIntusAgent-dist/` | 10 | Client interceptors and server entries including `server.cjs` |
| `package.json` and `README.md` | 2 | Metadata and shared documentation |

The package excludes Rust sources, Cargo output, legacy server binaries, offline server output, development scripts, tests, reports and promotional media. The README uses public GitHub assets.

## Native distribution

[The loader](native/loader.cjs) maps Node platform, architecture and Linux libc to the Rust target triple. Emulated processes use the process architecture. The Node-API addon includes SQLite. Installation requires no binary download hook. A missing or incompatible addon stops dashboard startup with a diagnostic. Never substitute an addon from the inspected project.

- **Build hosts** need stable Rust, Cargo and a native linker. Use Xcode Command Line Tools on macOS, a C build toolchain on Linux and Visual Studio C++ Build Tools with the matching MSVC architecture and Windows SDK on Windows. The musl build enables dynamic linking for the Node addon.
- **Linux** checks the mapped loader and then Node's diagnostic report. Ubuntu 22.04 and the Node Alpine images are CI baselines. Older glibc, other musl distributions, network filesystems and restricted containers need independent validation. Linux uses per-directory inotify watches and a bounded worker for new directories. Check inotify limits if a rescan is requested. The Rust watcher can fall back to bounded polling.
- **Windows** needs write access to the user data directory and the appropriate MSVC runtime. Stop running dashboards before replacing a locked addon. Test UNC shares, long paths and enterprise ACLs separately. Keep the runtime directory private using Windows ACLs. Optional diagnostic output can be unavailable where Unix permission checks cannot be satisfied.
- **Storage** uses the platform's application data location. For isolated runs set `CODEINTUS_DATA_DIR` and `CODEINTUS_RUNTIME_DIR` to separate private absolute directories outside the project. The second contains local session credentials.

After a source build, check the host package from the repository root.

```bash
npm run test:platform
npm run verify:package
npm pack --dry-run
npm pack
npm run test:packed -- ./codeintus-1.0.6-beta.1.tgz
```

The [packed test](scripts/test-packed.cjs) creates a temporary project with spaces and Unicode, restricts PATH, disables installation scripts and tests CLI startup, the dashboard bundle, indexing, graph edges, watcher delivery, external link rejection, agent installation, server console and network events, shutdown and removal. Pass an absolute path to a pnpm or Bun executable as the second argument on macOS. With Playwright already available and Chrome installed, append `npm --browser` after the tarball path for the rendered dashboard and browser console, network and SEO checks.

The [workflow](.github/workflows/native.yml) runs on pull requests, pushes to master and manual dispatch. It builds each target on matching hardware, runs locked Rust tests and loads the Node binding. Alpine uses Docker on each Linux CPU. A separate job combines the eight prebuild artifacts with compiled TypeScript, agents and dashboard, checks `npm run verify:package -- --all`, then packs once. The final jobs verify the checksum and target and run the installed CLI under Node 22 and 24. The minimum 22.12.0 is pinned outside Alpine. A successful build alone does not establish runtime support. Normal runs only verify. The [release guide](RELEASING.md) covers the two explicit release modes on `master`. Only the approved publishing job has OIDC access.

After the reviewed workflow is on the default branch, a maintainer can run the following commands. Select the run for the approved commit and check all jobs before using its artifact.

```bash
gh workflow run native.yml --repo Gagik666/codeintus --ref master -f mode=verify
gh run list --repo Gagik666/codeintus --workflow native.yml --limit 5 --json databaseId,headSha,status,conclusion
# Set RUN_ID to the matching databaseId.
gh run watch "$RUN_ID" --repo Gagik666/codeintus --exit-status
gh run download "$RUN_ID" --repo Gagik666/codeintus --name codeintus-npm --dir artifacts
cd artifacts
shasum -a 256 -c SHA256SUMS
tar -tzf codeintus-1.0.6-beta.1.tgz
```

The local `prepublishOnly` check rejects incomplete source-directory packs. It cannot certify a tarball supplied directly to npm. Use only the artifact from a fully successful run and obtain explicit approval before publication.
