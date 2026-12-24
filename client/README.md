# CodeIntus dashboard

The React 19 and Vite client displays the project tree, read-only file viewer, dependency graph and runtime inspectors. Redux Toolkit stores dashboard state. The backend serves project data and relays runtime events.

## Run locally

Follow the [checkout instructions](../CONTRIBUTING.md#build-a-checkout) first. From the repository root, run `npm run dev` to start both services. Vite serves the dashboard on port `5173` by default and proxies `/api`, `/debug` and `/ws` to port `3333`. Runtime agents connect directly to the backend.

For client-only changes, keep the server running and use these commands from the **repository root** as needed.

```bash
npm run dev --prefix client
npm run lint --prefix client
npm run build --prefix client
```

The client build runs TypeScript project checks before Vite. The root `npm run build:client` runs Vite directly. Both write to `client/dist/`.

## Find the relevant code

- [Home layout](src/pages/home/Home.tsx) and [dashboard components](src/components/home)
- [Project watcher](src/hooks/useProjectWatcher.ts) and [index status](src/hooks/useProjectIndexing.ts)
- [Runtime socket](src/hooks/useDebugSocket.ts), [event types](src/redux/debugSlice/types.ts) and [timeline state](src/redux/debugSlice/DebugSlice.ts)
- [Inspector components](src/components/home/debugPanel) and [SEO audit](../docs/seo-audit/README.md)

Check the [protocol guide](../CONTRIBUTING.md#websocket-contracts) before changing event handling.
