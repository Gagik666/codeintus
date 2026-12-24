# AGENTS.md — Guidelines for Antigravity & AI Agents

This file provides context, architectural guidelines, development workflows, and coding conventions for AI agents operating in the **CodeIntus** repository.

## Beta release policy

- Keep every release on `MAJOR.MINOR.PATCH-beta.N` until the project owner explicitly approves a stable release. Never promote a build to stable automatically.
- Check published npm versions and tags before choosing a version. Increment the Beta number for the same target (e.g. `-beta.1` to `-beta.2`). Start at `-beta.1` for a new, unreleased SemVer target.
- Synchronize the root manifest, lockfile and version fallback in `server/src/skills/skillGenerator.ts`. Keep the Beta badge and notice in the shared GitHub and npm README. Check the packaged README before release.
- Keep `publishConfig.tag` set to `beta`. Only publish when explicitly authorized, using `npm publish --tag beta`. Never assign a Beta to `latest`.

---

## 1. Project Overview

**CodeIntus** is a local-first debugging dashboard for JavaScript, React, Next.js and React Native / Expo. It combines a read-only project explorer, Network, Console and SEO inspectors, TypeScript interface generation, project indexing and AI navigation. See the [README](README.md) for setup and runtime limits.

The server binds to `127.0.0.1`. The CORS Proxy and Social Preview Checker can make outbound requests when enabled by the user.

## 2. Architecture & Monorepo Structure

Use the [project map](PROJECT_STRUCTURE.md) for the source layout and [WebSocket contracts](CONTRIBUTING.md#websocket-contracts) for message types.

- `bin/cli.js` starts the server and selects the project. The dashboard uses React and Vite in `client/`.
- `native/codeintus-core/` provides scanning, watching and SQLite storage. The TypeScript backend in `server/src/` manages indexing, runtime capture, Skills and MCP.
- `codeIntusAgent/` builds into `codeIntusAgent-dist/`. The runtime agent connects to `/agent`, the viewer to `/debug` and the file watcher client to `/ws`.

---

## 3. Essential Commands

### Root Workspace Commands

```bash
npm ci                         # Install root dependencies
npm ci --prefix client          # Install dashboard dependencies
npm ci --prefix server          # Install server dependencies
npm run dev                    # Run client & server concurrently in development mode
npm run build                  # Build Rust Core, agent, server and client, then verify the addon
npm run build:agent            # Compile codeIntusAgent/ -> codeIntusAgent-dist/
npm run build:server           # Compile server TS -> server/dist/
npm run build:client           # Build Vite client -> client/dist/
npm start                      # Start compiled server (serves client/dist)
npm run codeintus             # Run CLI entry against current directory
```

### Testing CLI Locally

```bash
npm link                       # Create global symlink for codeintus command
codeintus /path/to/project    # Run codeintus on any target project
```

### Server-Only (`cd server`)

```bash
npm run dev                    # Run with ts-node-dev (hot reload)
npm run build                  # Compile with tsc
npm run lint                   # Run ESLint
```

### Client-Only (`cd client`)

```bash
npm run dev                    # Vite dev server on port 5173 (proxies to :3333)
npm run build                  # tsc -b && vite build
npm run lint                   # Run ESLint
```

---

## 4. Key Implementation Details & Conventions

- **Safe Code Modification**: `agentInstaller.ts` uses `@babel/parser` to locate the top of the entry file (e.g. `index.tsx`, `App.tsx`, `main.tsx`) and inject `import "./codeIntusAgent"`, ensuring clean injection and idempotent removal.
- **Event Limits**: `debugSlice` caps stored events at 500 items, upserting by ID to prevent unbounded memory growth.
- **Port Resilience**: Uses `get-port` to fallback to an open port if `3333` is occupied.
- **Local Security**: Restricted to `127.0.0.1` by default to avoid exposing internal network activity.
- **Git & Ignore Filtering**: The file tree strictly honors `.gitignore` via the `ignore` package and live updates if `.gitignore` changes.
- **Monaco Editor**: Used in read-only mode to prevent accidental overwrites when inspecting target repositories.

---

## 5. Guidelines for Code Changes

1. **Keep Types in Sync**: Changes to event types in `codeIntusAgent/` must be mirrored in `client/src/components/home/debugPanel/utils/types.ts` and `client/src/redux/debugSlice/`.
2. **Build Validation**: Always verify builds across components after major changes (`npm run build` or targeted component builds).
3. **Preserve Compatibility**: Keep the agent injection footprint zero-dependency and compatible with diverse JavaScript/TypeScript bundlers (Vite, Webpack, Metro, etc.).
