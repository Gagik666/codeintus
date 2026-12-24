import {socialRoute} from "./routes/social";
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import treeRoute from './routes/tree.route';
import fileRoute from './routes/file.route';
import { createAgentRoutes } from './routes/agent.route';
import { createIndexingRoutes } from './routes/indexing.route';
import { createGraphRoutes } from './routes/graph.route';
import { createEditorRoutes } from './routes/editor.route';
import { installedNextProjectId } from './utils/agent/agentInstaller';
import { setupDebugHub } from './utils/agent/debugHub';
import { getCoreLoadError, listFilesCursor } from './native/codeIntusCore';
import { correlateRuntimeStackToWorkspaceAsync } from './skills/runtimeSourceCorrelator';
import { getProductionLifecycleController } from './utils/indexer/projectLifecycle';
import {
    createSkillsHttpRouter,
    initializeLocalApiSecurity,
    LOCAL_API_PREFIX,
    LOCAL_NAVIGATION_PREFIX,
    LocalNavigationAccess,
    updateLocalRuntimeProjects,
} from './skills';
import { createUiOriginPolicy } from './utils/security/uiOriginPolicy';

import { createCorsProxy, corsProxyAvailable } from "./routes/corsProxy";

const coreError = getCoreLoadError();
if (coreError) {
    process.stderr.write('[codeintus] ' + coreError.message + '\n');
    process.exit(1);
}

// Only the local CLI or a development server can offer runtime approval.
// Read launch settings before loading any project .env file.
const proxyAvailable = corsProxyAvailable(process.env, process.argv.includes("--local-dashboard"));
dotenv.config({ quiet: true } as any);

const targetDir = process.env.WORKING_DIR || process.cwd();
export const PROJECT_ID = installedNextProjectId(targetDir) ?? crypto.randomBytes(8).toString('hex');

const app = express();
const PORT = parseInt(process.env.PORT ?? '3333', 10);

const lifecycle = getProductionLifecycleController();
const securityConfig = initializeLocalApiSecurity({
    port: PORT,
    writeRuntimeFile: false,
});
const originPolicy = createUiOriginPolicy({ port: PORT });
const localNavigation = new LocalNavigationAccess();
const skillsRouter = createSkillsHttpRouter({ lifecycle, securityConfig, localNavigation });

// Native navigation rejects browser-origin requests before the dashboard CORS middleware.
app.use(LOCAL_NAVIGATION_PREFIX, skillsRouter.router);

// The compiled dashboard doesn't need to trust an unrelated Vite app on port 5173.
const proxyPolicy = path.basename(__dirname) === "dist"
    ? createUiOriginPolicy({ port: PORT, isDevelopment: false })
    : originPolicy;
const corsProxy = createCorsProxy(proxyPolicy, securityConfig, PROJECT_ID, proxyAvailable);
app.all("/api/cors/forward", corsProxy.forward);

app.use(cors({
    origin: (origin, cb) => {
        // Allow requests with no origin (curl, Postman, same-origin)
        // and only localhost / 127.0.0.1 browser origins
        if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            cb(null, true);
        } else {
            cb(new Error('CORS: external origin blocked'));
        }
    },
}));
app.use(express.json());
app.post("/api/cors/session", corsProxy.configure);

app.post("/api/social",socialRoute(originPolicy,securityConfig, (id,url,signal) => requestSeoImage(PROJECT_ID,id,url,signal)));
app.use("/api/tree", treeRoute);
app.use("/api/file", fileRoute);
app.use("/api/agent", createAgentRoutes({ onAgentRemoved: corsProxy.reset, projectId: PROJECT_ID, lifecycle, localNavigation, securityConfig, originPolicy, port: PORT }));
app.use("/api/projects", createIndexingRoutes(lifecycle));
app.use("/api/projects", createGraphRoutes(lifecycle));
app.use("/api/editor", createEditorRoutes(lifecycle, { securityConfig, originPolicy }));
app.use(LOCAL_API_PREFIX, skillsRouter.router);

// Expose project ID to clients
app.get("/api/project-id", (_req, res) => {
    res.json({ projectId: PROJECT_ID });
});

// ── Serve built client (production mode) ──────────────────────────────────────
// __dirname в CommonJS = server/dist, поэтому ../../client/dist
const clientDist = path.resolve(__dirname, '../../client/dist');
const clientIndex = path.join(clientDist, 'index.html');

if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
}

// SPA fallback — всё остальное (не /api/*) отдаём index.html
app.get('/{*path}', (req, res) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } });
        return;
    }
    if (!fs.existsSync(clientIndex)) {
        res.status(503).send('Client not built. Run: npm run build:client');
        return;
    }
    // Используем { root } — это единственный надёжный способ в Express 4/5
    res.sendFile('index.html', { root: clientDist });
});

// Создаём HTTP-сервер вручную чтобы подцепить WebSocket на тот же порт
const httpServer = http.createServer(app);

// Debug WebSocket hub (агент → /agent, viewer → /debug)
const sourcePathCache = new Map<string, { expiresAt: number; paths: Set<string> }>();
async function getKnownProjectPaths(projectId: string, canonicalRoot: string): Promise<Set<string>> {
    const cached = sourcePathCache.get(projectId);
    if (cached && cached.expiresAt > Date.now()) return cached.paths;
    const paths = new Set<string>();
    let afterId = 0;
    while (paths.size < 50_000) {
        const page = await listFilesCursor(canonicalRoot, { afterFileId: afterId, limit: 1000 });
        if (page.length === 0) break;
        for (const file of page) {
            if (file.relativePath) paths.add(file.relativePath);
            afterId = Math.max(afterId, file.fileId);
        }
        if (page.length < 1000) break;
    }
    sourcePathCache.set(projectId, { expiresAt: Date.now() + 30_000, paths });
    return paths;
}

const requestSeoImage = setupDebugHub(httpServer, {
    onAgent: corsProxy.connect,
    isNextProject: id => id === PROJECT_ID && installedNextProjectId(targetDir) === id,
    enrichNetworkEvent: async (projectId, event) => {
        const project = lifecycle.listOpenProjects().find(
            (entry) => entry.projectId === projectId || entry.runtimeProjectId === projectId
        );
        if (!project || typeof event.callSiteStack !== 'string') return null;
        const knownRelativePaths = await getKnownProjectPaths(projectId, project.canonicalRoot);
        const correlation = await correlateRuntimeStackToWorkspaceAsync({
            stack: event.callSiteStack,
            canonicalRoot: project.canonicalRoot,
            knownRelativePaths,
            runtimeMeta:
                event.runtimeMeta && typeof event.runtimeMeta === 'object'
                    ? event.runtimeMeta as any
                    : null,
        });
        if (correlation.status !== 'resolved' || !correlation.sourceLocation) return null;
        return {
            sourceLocation: {
                projectId,
                relativePath: correlation.sourceLocation.filePath,
                line: correlation.sourceLocation.line,
                column: correlation.sourceLocation.column,
                ...(correlation.sourceLocation.symbolName
                    ? { functionName: correlation.sourceLocation.symbolName }
                    : {}),
                resolution: correlation.method,
            },
        };
    },
});

// Bind to localhost only — never expose to the network
const HOST = '127.0.0.1';

httpServer.listen(PORT, HOST, () => {
    const writtenSec = initializeLocalApiSecurity({
        port: PORT,
        token: securityConfig.token,
        expiresAtMs: securityConfig.expiresAtMs,
        writeRuntimeFile: true,
    });
    securityConfig.serverInstanceId = writtenSec.serverInstanceId;
    securityConfig.runtimeInfoPath = writtenSec.runtimeInfoPath;
    securityConfig.activeRuntimePointerPath = writtenSec.activeRuntimePointerPath;
    process.stdout.write(`ready on http://localhost:${PORT}\nWatching: ${targetDir}\n`);
    lifecycle
        .openProject(targetDir, httpServer, { projectId: PROJECT_ID })
        .then((handle) =>
            handle.startupPromise.finally(() => {
                const open = lifecycle.listOpenProjects();
                updateLocalRuntimeProjects(
                    securityConfig,
                    open.map((p) => ({
                        projectId: p.projectId ?? p.runtimeProjectId ?? PROJECT_ID,
                        projectName: p.projectName,
                        canonicalRoot: p.canonicalRoot,
                    }))
                );
            })
        )
        .catch((err) => {
            process.stderr.write(
                `[codeintus] Failed to open project lifecycle for ${targetDir}: ${err instanceof Error ? err.message : String(err)}\n`
            );
        });
});

let shuttingDown = false;
const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await skillsRouter.close().catch(() => {});
    await lifecycle.shutdown().catch(() => {});
    httpServer.close(() => {
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
};
// IPC shutdown lets the CLI flush the watcher and SQLite on Windows too.
if (process.send) {
    process.on('message', message => { if (message === 'shutdown') void shutdown(); });
    process.on('disconnect', () => void shutdown());
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
