# CodeIntus project map

[Quick start](README.md#quick-start) · [Build and test](CONTRIBUTING.md) · [WebSocket contracts](CONTRIBUTING.md#websocket-contracts) · [Package contents](CONTRIBUTING.md#expected-package-contents)

CodeIntus has two independent sources of information. Opening a project starts local indexing. Installing the Runtime Debug Agent adds observations from the running application. The dashboard can use both, and AI hosts can navigate the index without instrumenting the application.

## Start a session

[The CLI](bin/cli.js) selects the target directory and a free port, then passes `WORKING_DIR` and `PORT` to the server. The CLI and package metadata live at the root. The [client](client/package.json) and [server](server/package.json) maintain separate dependency sets.

| Entry point | Responsibility |
| --- | --- |
| [server/src/index.ts](server/src/index.ts) | Binds Express to loopback, serves the production dashboard, mounts HTTP routes and starts the project lifecycle and WebSocket services. |
| [server/src/socialServer.ts](server/src/socialServer.ts) | Runs the standalone Social Preview Checker for `--social-preview` without opening a project. |
| [client/src/pages/home/Home.tsx](client/src/pages/home/Home.tsx) | Composes the dashboard from the explorer, file viewer, menus and debug panel. |
| [client/vite.config.ts](client/vite.config.ts) | Configures dashboard assets and routes development traffic to the backend. |

## Follow a file change

1. [Rust Core](native/codeintus-core/src) exposes the scanner, watcher and SQLite storage through [the Node.js binding](server/src/native/codeIntusCore.ts). Cargo builds the Node-API addon. The [loader](native/loader.cjs) resolves a precompiled binary in `native/prebuilds/<target>/` relative to the package. See [native distribution](CONTRIBUTING.md#native-distribution) for build and installation checks.
2. [The watcher](server/src/utils/watcher/watcherService.ts) prefers the native backend and can fall back to Chokidar. It coalesces events, updates the [incremental tree](server/src/utils/tree) and notifies the dashboard over `/ws`. [File utilities](server/src/utils/file) handle ignore rules and tree construction.
3. [Project lifecycle](server/src/utils/indexer/projectLifecycle.ts) coordinates the project index. The [pipeline manager](server/src/utils/indexer/indexPipelineManager.ts) runs [stages](server/src/utils/indexer/stages) for discovery, classification, source parsing, symbols, dependencies, literals, references, graph construction and knowledge indexing.
4. The [storage layer](native/codeintus-core/src/storage) keeps project data in a local SQLite database. The [knowledge layer](server/src/utils/indexer/knowledge) selects relevant source excerpts, checks relationships and fits results into a requested budget.
5. The [indexing](server/src/routes/indexing.route.ts) and [graph](server/src/routes/graph.route.ts) routes expose project status and relationships under `/api/projects`. The dashboard tracks index readiness separately from its file tree.

## Follow a runtime request

| Layer | Start here | What it does |
| --- | --- | --- |
| Installation | [Agent installer](server/src/utils/agent/agentInstaller.ts) | Detects project conventions, copies compiled templates, connects supported entry points and handles removal. Next.js has separate browser and Node.js hooks. |
| Browser and React Native | [Client entry](codeIntusAgent/index.ts) and [interceptors](codeIntusAgent/interceptors) | Captures fetch, XHR, console and error events. The entry also provides Axios and Socket.IO helpers. Only browsers collect SEO snapshots. |
| Node.js | [Server entry](codeIntusAgent/server.js) | Captures server console output and observes outbound requests through Undici and Node HTTP diagnostics. The build bundles this entry as `server.cjs`. |
| Transport | [Shared bridge](codeIntusAgent/shared.ts) and [debug hub](server/src/utils/agent/debugHub.ts) | Serialize bounded events, connect runtimes through `/agent` and deliver events to viewers through `/debug`. |
| Dashboard | [Socket hook](client/src/hooks/useDebugSocket.ts), [Redux slice](client/src/redux/debugSlice) and [debug panel](client/src/components/home/debugPanel) | Decode individual events and batches, update request rows by ID and render runtime filters, Network, Console and SEO views. |

### Optional browser features

- **CORS Proxy.** [Session configuration and forwarding](server/src/routes/corsProxy.ts) use `/api/cors/session` and `/api/cors/forward`. The agent routes eligible browser requests only after configuration. See the [security boundaries](docs/cors-proxy.md#security-and-compatibility).
- **SEO Inspector.** [The browser collector](codeIntusAgent/interceptors/seoInspector.ts) sends page evidence to the [dashboard audit and preview components](client/src/components/home/debugPanel/seo). [Local checks](docs/seo-audit/README.md) run against that evidence.
- **Social Preview Checker.** [The social route](server/src/routes/social.ts) handles opt-in URL checks. [Public resource validation](server/src/utils/security/publicResource.ts) restricts destinations. See [preview modes](docs/seo-audit/social-preview.md).

## Follow an AI query

[Skill management](server/src/skills/skillManager.ts) installs host-specific instructions and project bindings. The [query service](server/src/skills/projectQueryService.ts) answers requests using the live index. It supports navigation to likely entry points, focused inspection of source ranges and broader context retrieval.

| Connection | Implementation | Access model |
| --- | --- | --- |
| Native MCP | [Registration](server/src/mcp/registration.ts) and [stdio tools](server/src/mcp/stdio.ts) | Antigravity launches a local process for the configured workspace. |
| Local navigation | [Access control](server/src/skills/localNavigationAccess.ts) | Explicit, project-wide permission enables read-only requests under `/api/navigation/v1` for the session. |
| Authenticated REST | [HTTP router](server/src/skills/skillsHttpRouter.ts) | Requests under `/api/skills/v1` use credentials. A trusted operator can issue a project-scoped grant. |

See [AI integration guides](docs/skills/overview.md) for installation, host verification and access revocation.

## Source and generated files

Edit the source directories. The root build generates `codeIntusAgent-dist/`, `server/dist/`, `client/dist/` and a host-specific native addon. The installer copies the agent into the target project, where its generated files are separate from this checkout.

[Build and test scripts](scripts) use [synthetic fixtures](scripts/fixtures). Public screenshots live in [assets](assets) and [the SEO guide](docs/seo-audit). Keep diagnostic exports and private evaluation data out of Git and npm.
