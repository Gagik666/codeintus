# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

CodeIntus is a local debugging dashboard with browser and Node.js runtime agents, a Rust-backed project index, Skills and MCP. The [project map](PROJECT_STRUCTURE.md) describes the architecture. The [contributor guide](CONTRIBUTING.md) covers setup, development commands, event contracts, tests and package contents.

## Common Commands

From the checkout root, follow the [build prerequisites](CONTRIBUTING.md#build-a-checkout).

```bash
npm ci
npm ci --prefix client
npm ci --prefix server
npm run build
```

Use `npm run dev` for development or `node bin/cli.js .` to run the built CLI. Run `npm pack --dry-run` to inspect the package. Follow the [Beta release policy](AGENTS.md#beta-release-policy). Publish only with explicit approval using `npm publish --tag beta`.

## Development Notes

- **Entry point in dev mode:** `bin/cli.js --dev` runs `ts-node-dev` for server and `vite` for client concurrently.
- **Entry point in prod:** `bin/cli.js` runs `node server/dist/index.js` (expects `server/dist/` and `client/dist/` to exist).
- **Agent installation:** Server scans target project for entry files (e.g., `src/index.tsx`, `App.tsx`, `main.tsx`), copies `codeIntusAgent-dist/` template, injects `import "./codeIntusAgent"` at the top using `@babel/parser` for safe AST-based injection.
- **File tree respects `.gitignore`:** `utils/file/gitignoreLoader.ts` parses patterns, `utils/file/buildTree.ts` builds the tree.
- **Monaco editor:** Used read-only for syntax-highlighted file viewing in the UI.
- **Debug events limit:** `debugSlice` stores max 500 events (oldest dropped), upserts by ID to prevent unbounded memory growth.
- **Port resilience:** Uses `get-port` to fallback to next available port if `3333` is occupied.
- **Local security:** The dashboard binds to `127.0.0.1`. The optional CORS Proxy and social URL checks make outbound requests.

## Key Implementation Details

- **Safe Code Modification**: `agentInstaller.ts` uses `@babel/parser` to locate the top of the entry file and inject `import "./codeIntusAgent"`, ensuring clean injection and idempotent removal.
- **Event Types Synchronization**: Changes to event types in `codeIntusAgent/` must be mirrored in `client/src/components/home/debugPanel/utils/types.ts` and `client/src/redux/debugSlice/`.
- **Zero-dependency Agent**: Keep the agent injection footprint zero-dependency and compatible with diverse JavaScript/TypeScript bundlers (Vite, Webpack, Metro, etc.).
- **Git & Ignore Filtering**: The file tree strictly honors `.gitignore` via the `ignore` package and live updates if `.gitignore` changes.

## Testing Changes

Use the [focused checks](CONTRIBUTING.md#select-focused-checks) for affected components. Rust tests use Cargo. JavaScript and integration checks run through Node scripts.

After making changes to server or client:
1. Run `npm run build` from root
2. Test with `npm link && codeintus /path/to/test-project`
3. Open the URL printed by the CLI
4. Install agent via UI, verify console/network interception works

## Port Configuration

Default port: `3333`. Override with `PORT=<num> codeintus .`

The CLI selects another available port if the requested one is occupied. Vite’s development proxy targets port `3333`.
