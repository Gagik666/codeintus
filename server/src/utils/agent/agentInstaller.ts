import path from "node:path";
import { createHash } from "node:crypto";
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
import fs from "node:fs/promises";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { parse } from "@babel/parser";
import * as t from "@babel/types";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type ProjectKind =
  | "vite-react"
  | "cra-react"
  | "webpack-react"
  | "nextjs"
  | "expo"
  | "react-native"
  | "plain-web"
  | "unknown";

export interface BootstrapFile {
  file: string;
  reason: string;
  confidence: number; // 0–1
}

export type InstallStrategy =
  | { strategy: "inject-import"; targetFile: string; reason: string; confidence: number }
  | { strategy: "patch-html";    htmlFile: string;   scriptSrc: string; reason: string; confidence: number }
  | { strategy: "manual";        reason: string };

export interface InstallResult {
  success: boolean;
  alreadyInstalled: boolean;
  entryFile?: string;
  agentFile?: string;
  projectKind?: ProjectKind;
  strategy?: string;
  error?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function readJson(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf-8")) as Record<string, unknown>;
  } catch { return null; }
}

async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1 — detect project kind
// ─────────────────────────────────────────────────────────────────────────────

export async function detectProjectKind(targetDir: string): Promise<ProjectKind> {
  const pkg = await readJson(path.join(targetDir, "package.json"));
  if (!pkg) return "unknown";

  const deps = {
    ...((pkg.dependencies ?? {}) as Record<string, string>),
    ...((pkg.devDependencies ?? {}) as Record<string, string>),
  };

  if (deps["next"]) return "nextjs";
  if (deps["expo"] || deps["@expo/cli"] || deps["expo-router"]) return "expo";
  if (deps["react-native"] && !deps["expo"]) return "react-native";
  // react-scripts takes priority over vite (project may have both)
  if (deps["react-scripts"]) return "cra-react";
  if (deps["vite"] || deps["@vitejs/plugin-react"] || deps["@vitejs/plugin-react-swc"]) return "vite-react";
  if (deps["webpack"] || deps["@webpack-cli/generators"]) return "webpack-react";
  if (await fileExists(path.join(targetDir, "index.html")) && !deps["react"]) return "plain-web";
  if (deps["react"]) return "webpack-react";
  return "unknown";
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2 — semantic bootstrap scan
// ─────────────────────────────────────────────────────────────────────────────

const WEB_BOOTSTRAP_PATTERNS = [
  /createRoot\s*\(/,
  /ReactDOM\.render\s*\(/,
  /hydrateRoot\s*\(/,
];

const RN_BOOTSTRAP_PATTERNS = [
  /registerRootComponent\s*\(/,
  /AppRegistry\.registerComponent\s*\(/,
  /AppRegistry\.registerHeadlessTask\s*\(/,
];

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".expo", "coverage", "__tests__"]);

async function scanDirForPattern(
  dir: string,
  patterns: RegExp[],
  maxDepth = 3,
  _depth = 0,
): Promise<BootstrapFile | null> {
  if (_depth > maxDepth) return null;
  let entries: import("node:fs").Dirent[];
  try { entries = await fs.readdir(dir, { withFileTypes: true }) as import("node:fs").Dirent[]; } catch { return null; }

  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      const found = await scanDirForPattern(full, patterns, maxDepth, _depth + 1);
      if (found) return found;
    } else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.(test|spec|stories)\.(tsx?|jsx?)$/.test(entry.name)) {
      let source: string;
      try { source = await fs.readFile(full, "utf-8"); } catch { continue; }
      for (const pattern of patterns) {
        if (pattern.test(source)) {
          return { file: full, reason: `matches ${pattern}`, confidence: 0.9 };
        }
      }
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3 — per-framework adapters
// ─────────────────────────────────────────────────────────────────────────────

async function resolveVitePlan(targetDir: string): Promise<InstallStrategy> {
  // 1. Try to find <script type="module" src="..."> in index.html
  for (const htmlPath of ["index.html", "public/index.html"]) {
    const htmlFile = path.join(targetDir, htmlPath);
    if (!(await fileExists(htmlFile))) continue;

    const html = await fs.readFile(htmlFile, "utf-8");
    const match =
      html.match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i) ??
      html.match(/<script[^>]+src=["']([^"']+)["'][^>]+type=["']module["']/i);

    if (match) {
      const scriptFile = path.join(targetDir, match[1].replace(/^\//, ""));
      if (await fileExists(scriptFile)) {
        return { strategy: "inject-import", targetFile: scriptFile, confidence: 0.95,
          reason: `Vite: index.html <script type="module" src="${match[1]}">` };
      }
    }
  }

  // 2. Semantic scan — look for createRoot / ReactDOM.render in JS/JSX/TS/TSX
  const found = await scanDirForPattern(targetDir, WEB_BOOTSTRAP_PATTERNS);
  if (found) return { strategy: "inject-import", targetFile: found.file, confidence: found.confidence,
    reason: `Vite semantic: ${found.reason}` };

  // 3. Well-known candidate filenames
  const found2 = await resolveCandidateFallback(targetDir);
  if (found2.strategy === "inject-import") return { ...found2, reason: `Vite candidate: ${found2.reason}` };

  // 4. Last resort — patch index.html if it exists
  for (const htmlPath of ["index.html", "public/index.html"]) {
    const htmlFile = path.join(targetDir, htmlPath);
    if (await fileExists(htmlFile)) {
      return { strategy: "patch-html", htmlFile, scriptSrc: "/codeIntusAgent.js",
        confidence: 0.5, reason: "Vite: index.html found, no JS entry detected" };
    }
  }

  return { strategy: "manual", reason: "Vite project: no entry file found" };
}

async function resolveNextjsPlan(targetDir: string): Promise<InstallStrategy> {
  const candidates = [
    "src/app/layout.tsx", "src/app/layout.jsx",
    "app/layout.tsx",     "app/layout.jsx",
    "src/pages/_app.tsx", "src/pages/_app.jsx",
    "pages/_app.tsx",     "pages/_app.jsx",
  ];
  for (const c of candidates) {
    const full = path.join(targetDir, c);
    if (await fileExists(full)) {
      return { strategy: "inject-import", targetFile: full, confidence: 0.9, reason: `Next.js: found ${c}` };
    }
  }
  return { strategy: "manual", reason: "Next.js: no _app / layout file found" };
}

async function resolveExpoPlan(targetDir: string): Promise<InstallStrategy> {
  const pkg = await readJson(path.join(targetDir, "package.json"));
  const mainField = pkg?.main && typeof pkg.main === "string" ? pkg.main : null;

  // ── 1. expo-router: "main" === "expo-router/entry" or expo-router dep ────
  //    Entry point is the root layout: app/_layout.tsx (or app/_layout.jsx, etc.)
  const isExpoRouter =
    mainField === "expo-router/entry" ||
    !!(pkg?.dependencies as Record<string, string> | undefined)?.["expo-router"] ||
    !!(pkg?.devDependencies as Record<string, string> | undefined)?.["expo-router"];

  if (isExpoRouter) {
    const routerLayouts = [
      "app/_layout.tsx", "app/_layout.jsx", "app/_layout.ts", "app/_layout.js",
      "src/app/_layout.tsx", "src/app/_layout.jsx",
    ];
    for (const c of routerLayouts) {
      const full = path.join(targetDir, c);
      if (await fileExists(full)) {
        return { strategy: "inject-import", targetFile: full, confidence: 0.95,
          reason: `Expo Router: found ${c}` };
      }
    }
    // expo-router detected but no _layout — fall through to other methods
  }

  // ── 2. package.json "main" — file path (not a node module) ───────────────
  if (mainField && !mainField.includes("/node_modules") && !mainField.startsWith("@") && !mainField.includes("expo-router")) {
    const mainFile = path.join(targetDir, mainField);
    if (await fileExists(mainFile)) {
      return { strategy: "inject-import", targetFile: mainFile, confidence: 0.95,
        reason: `Expo: package.json "main": "${mainField}"` };
    }
    // Try resolving without/with extension
    const base = mainFile.replace(/\.[jt]sx?$/, "");
    for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
      const candidate = base + ext;
      if (await fileExists(candidate)) {
        return { strategy: "inject-import", targetFile: candidate, confidence: 0.9,
          reason: `Expo: package.json "main" resolved to ${path.basename(candidate)}` };
      }
    }
  }

  // ── 3. app.json / app.config.js: expo.entryPoint ─────────────────────────
  for (const cfgName of ["app.json", "app.config.json"]) {
    const appJson = await readJson(path.join(targetDir, cfgName));
    if (appJson) {
      const expo = (appJson.expo ?? appJson) as Record<string, unknown>;
      if (typeof expo.entryPoint === "string") {
        const ep = path.join(targetDir, expo.entryPoint);
        if (await fileExists(ep)) {
          return { strategy: "inject-import", targetFile: ep, confidence: 0.9,
            reason: `Expo: ${cfgName} "entryPoint": "${expo.entryPoint}"` };
        }
      }
    }
  }

  // ── 4. Semantic scan: registerRootComponent / AppRegistry ─────────────────
  const found = await scanDirForPattern(targetDir, RN_BOOTSTRAP_PATTERNS);
  if (found) return { strategy: "inject-import", targetFile: found.file, confidence: found.confidence,
    reason: `Expo semantic: ${found.reason}` };

  // ── 5. Well-known root-level entry candidates for bare Expo projects ──────
  const EXPO_ROOT_CANDIDATES = [
    "index.ts", "index.tsx", "index.js", "index.jsx",
    "App.tsx",  "App.jsx",   "App.ts",   "App.js",
  ];
  for (const c of EXPO_ROOT_CANDIDATES) {
    const full = path.join(targetDir, c);
    if (await fileExists(full)) {
      return { strategy: "inject-import", targetFile: full, confidence: 0.6,
        reason: `Expo root fallback: found ${c}` };
    }
  }

  return { strategy: "manual", reason: "Expo: no entry file found. Add import \"./codeIntusAgent\" manually to your root component or index file." };
}

async function resolveReactNativePlan(targetDir: string): Promise<InstallStrategy> {
  const pkg = await readJson(path.join(targetDir, "package.json"));
  const mainField = pkg?.main && typeof pkg.main === "string" ? pkg.main : null;

  if (mainField && !mainField.includes("expo-router")) {
    const mainFile = path.join(targetDir, mainField);
    if (await fileExists(mainFile)) {
      return { strategy: "inject-import", targetFile: mainFile, confidence: 0.95,
        reason: `React Native: package.json "main": "${mainField}"` };
    }
    const base = mainFile.replace(/\.[jt]sx?$/, "");
    for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
      const candidate = base + ext;
      if (await fileExists(candidate)) {
        return { strategy: "inject-import", targetFile: candidate, confidence: 0.9,
          reason: `React Native: package.json "main" resolved to ${path.basename(candidate)}` };
      }
    }
  }

  const found = await scanDirForPattern(targetDir, RN_BOOTSTRAP_PATTERNS);
  if (found) return { strategy: "inject-import", targetFile: found.file, confidence: found.confidence,
    reason: `React Native semantic: ${found.reason}` };

  // Root-level candidates
  for (const c of ["index.ts", "index.tsx", "index.js", "index.jsx", "App.tsx", "App.jsx"]) {
    const full = path.join(targetDir, c);
    if (await fileExists(full)) {
      return { strategy: "inject-import", targetFile: full, confidence: 0.6,
        reason: `React Native root fallback: found ${c}` };
    }
  }

  return resolveCandidateFallback(targetDir);
}

async function resolveCraPlan(targetDir: string): Promise<InstallStrategy> {
  const found = await scanDirForPattern(targetDir, WEB_BOOTSTRAP_PATTERNS);
  if (found) return { strategy: "inject-import", targetFile: found.file, confidence: found.confidence,
    reason: `CRA: ${found.reason}` };

  const htmlFile = path.join(targetDir, "public", "index.html");
  if (await fileExists(htmlFile)) {
    return { strategy: "patch-html", htmlFile, scriptSrc: "/codeIntusAgent.js",
      confidence: 0.5, reason: "CRA: public/index.html" };
  }

  return { strategy: "manual", reason: "CRA: no bootstrap file found" };
}

async function resolveGenericReactPlan(targetDir: string): Promise<InstallStrategy> {
  const found = await scanDirForPattern(targetDir, [...WEB_BOOTSTRAP_PATTERNS, ...RN_BOOTSTRAP_PATTERNS]);
  if (found) return { strategy: "inject-import", targetFile: found.file, confidence: found.confidence,
    reason: `Generic React: ${found.reason}` };

  return resolveCandidateFallback(targetDir);
}

// Last resort — classic name list
const ENTRY_CANDIDATES = [
  "src/main.tsx", "src/main.jsx", "src/main.ts", "src/main.js",
  "src/index.tsx", "src/index.jsx", "src/index.ts", "src/index.js",
  "src/App.tsx",   "src/App.jsx",
  "main.tsx",      "main.jsx",    "main.ts",    "main.js",
  "index.tsx",     "index.jsx",   "index.ts",   "index.js",
  "App.tsx",       "App.jsx",
];

async function resolveCandidateFallback(targetDir: string): Promise<InstallStrategy> {
  for (const candidate of ENTRY_CANDIDATES) {
    const full = path.join(targetDir, candidate);
    if (await fileExists(full)) {
      return { strategy: "inject-import", targetFile: full, confidence: 0.4, reason: `Fallback candidate: ${candidate}` };
    }
  }
  return { strategy: "manual", reason: "No entry file found by any method" };
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4 — build install plan
// ─────────────────────────────────────────────────────────────────────────────

export async function buildInstallPlan(targetDir: string): Promise<{ kind: ProjectKind; plan: InstallStrategy }> {
  const kind = await detectProjectKind(targetDir);

  let plan: InstallStrategy;
  switch (kind) {
    case "vite-react":    plan = await resolveVitePlan(targetDir);        break;
    case "nextjs":        plan = await resolveNextjsPlan(targetDir);      break;
    case "expo":          plan = await resolveExpoPlan(targetDir);        break;
    case "react-native":  plan = await resolveReactNativePlan(targetDir); break;
    case "cra-react":
    case "webpack-react": plan = await resolveCraPlan(targetDir);         break;
    default:              plan = await resolveGenericReactPlan(targetDir);break;
  }

  return { kind, plan };
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 5 — AST-based import injection
// ─────────────────────────────────────────────────────────────────────────────

const AGENT_IMPORT_MARKER = "./codeIntusAgent";

function injectImportAst(source: string, importPath: string): string {
  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx", "decorators-legacy", "classProperties"],
      errorRecovery: true,
    });
  } catch {
    return injectImportLineBased(source, importPath);
  }

  const importLine = `import "${importPath}"; // codeintus agent\n`;

  // Find end position of the last ImportDeclaration
  let lastImportEnd = -1;
  for (const node of ast.program.body) {
    if (t.isImportDeclaration(node) && node.end != null) {
      lastImportEnd = node.end;
    }
  }

  if (lastImportEnd < 0) return importLine + source;
  return source.slice(0, lastImportEnd) + "\n" + importLine.trimEnd() + source.slice(lastImportEnd);
}

function injectImportLineBased(source: string, importPath: string): string {
  const lines = source.split("\n");
  let lastImportIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(import\s|export\s+\*|\/\/\s*@ts-nocheck)/.test(lines[i])
      || /^\s*const\s+\w+\s*=\s*require\(/.test(lines[i])) {
      lastImportIdx = i;
    }
  }
  const importLine = `import "${importPath}"; // codeintus agent`;
  if (lastImportIdx >= 0) {
    lines.splice(lastImportIdx + 1, 0, importLine);
  } else {
    lines.unshift(importLine);
  }
  return lines.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 5b — Next.js integration (browser-only boundary)
//
// A bare `import "./codeIntusAgent"` in app/layout.tsx runs ONLY on the server
// (Server Component) and never reaches the browser, so nothing is intercepted.
// We resolve one of three browser-safe strategies:
//   • instrumentation    — Next ≥ 15.3: instrumentation-client.{ts,js} (client-only hook)
//   • layout-client      — App Router < 15.3: "use client" wrapper rendered in <body>
//   • pages-import       — Pages Router < 15.3: guarded import in pages/_app
// ─────────────────────────────────────────────────────────────────────────────

type NextMode = "instrumentation" | "layout-client" | "pages-import";

interface NextPlan {
  mode: NextMode;
  agentParentDir: string; // where codeIntusAgent/ folder is written
  targetFile: string;     // file created / modified
  isTs: boolean;
}

async function getNextVersion(targetDir: string): Promise<[number, number]> {
  const pkg = await readJson(path.join(targetDir, "package.json"));
  const deps = { ...((pkg?.dependencies ?? {}) as Record<string, string>),
                 ...((pkg?.devDependencies ?? {}) as Record<string, string>) };
  const raw = deps["next"];
  if (!raw) return [0, 0];
  const m = raw.match(/(\d+)\.(\d+)/);
  if (!m) return [999, 999]; // "latest" / "canary" → assume newest
  return [parseInt(m[1], 10), parseInt(m[2], 10)];
}

const NEXT_APP_LAYOUTS = [
  "src/app/layout.tsx", "src/app/layout.jsx", "src/app/layout.js",
  "app/layout.tsx",     "app/layout.jsx",     "app/layout.js",
];
const NEXT_PAGES_APPS = [
  "src/pages/_app.tsx", "src/pages/_app.jsx", "src/pages/_app.js",
  "pages/_app.tsx",     "pages/_app.jsx",     "pages/_app.js",
];

async function resolveNextPlan(targetDir: string): Promise<NextPlan | null> {
  const isTs = await fileExists(path.join(targetDir, "tsconfig.json"));
  const [major, minor] = await getNextVersion(targetDir);
  const useInstrumentation = major > 15 || (major === 15 && minor >= 3);

  let layout: string | null = null;
  for (const c of NEXT_APP_LAYOUTS) {
    if (await fileExists(path.join(targetDir, c))) { layout = c; break; }
  }
  let pagesApp: string | null = null;
  for (const c of NEXT_PAGES_APPS) {
    if (await fileExists(path.join(targetDir, c))) { pagesApp = c; break; }
  }

  // Place the agent folder / instrumentation file at src/ or project root.
  const anchor = layout ?? pagesApp ?? "";
  const usesSrc = anchor.startsWith("src/") ||
    (!anchor && await fileExists(path.join(targetDir, "src")));
  const base = usesSrc ? path.join(targetDir, "src") : targetDir;

  if (useInstrumentation) {
    const ext = await fileExists(path.join(base, "instrumentation-client.ts")) ? "ts"
      : await fileExists(path.join(base, "instrumentation-client.js")) ? "js" : isTs ? "ts" : "js";
    return { mode: "instrumentation", agentParentDir: base,
      targetFile: path.join(base, `instrumentation-client.${ext}`), isTs };
  }
  if (layout) {
    return { mode: "layout-client", agentParentDir: base,
      targetFile: path.join(targetDir, layout), isTs };
  }
  if (pagesApp) {
    return { mode: "pages-import", agentParentDir: base,
      targetFile: path.join(targetDir, pagesApp), isTs };
  }
  return null;
}

/** Relative POSIX import specifier from `fromFile`'s dir to `toTarget`. */
function relImport(fromFile: string, toTarget: string): string {
  let rel = path.relative(path.dirname(fromFile), toTarget);
  if (!rel.startsWith(".")) rel = "./" + rel;
  return rel.split(path.sep).join("/");
}

/** AST-safe injection of a full import line (default/named/side-effect). */
function injectImportLine(source: string, importLine: string): string {
  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx", "decorators-legacy", "classProperties"],
      errorRecovery: true,
    });
  } catch {
    return injectImportLineFallback(source, importLine);
  }
  let lastImportEnd = -1;
  for (const node of ast.program.body) {
    if (t.isImportDeclaration(node) && node.end != null) lastImportEnd = node.end;
  }
  if (lastImportEnd < 0) return injectImportLineFallback(source, importLine);
  return source.slice(0, lastImportEnd) + "\n" + importLine.trimEnd() + source.slice(lastImportEnd);
}

function injectImportLineFallback(source: string, importLine: string): string {
  const lines = source.split("\n");
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(import\s|export\s+\*)/.test(lines[i])
      || /^\s*const\s+\w+\s*=\s*require\(/.test(lines[i])) {
      idx = i;
    } else if (idx === -1 && /^\s*["']use client["'];?/.test(lines[i])) {
      idx = i; // insert right after a leading "use client" directive
    }
  }
  if (idx >= 0) lines.splice(idx + 1, 0, importLine);
  else lines.unshift(importLine);
  return lines.join("\n");
}

/** Insert a JSX child right after the opening <body> tag. Returns null if none. */
function injectBodyChild(source: string, jsx: string): string | null {
  const re = /<body(\s[^>]*)?>/;
  if (!re.test(source)) return null;
  return source.replace(re, (m) => `${m}\n        ${jsx}`);
}

function buildNextClientWrapper(): string {
  return `"use client";
// codeintus agent — client boundary (browser-only). Auto-generated, do not edit.
import { useEffect } from "react";

export default function CodeIntusAgent() {
  useEffect(() => {
    import("./index");
  }, []);
  return null;
}
`;
}

const generatedHook = "// Generated by CodeIntus (runtime inspector entry)\n";
const serverInit = '\n  if (process.env.NEXT_RUNTIME === "nodejs" && (process.env.NODE_ENV === "development" || process.env.CODEINTUS_SERVER_DEBUG === "1")) {\n    require("./codeIntusAgent/server.cjs").startServerInspector(); // codeintus agent\n  }\n';
const registerHook = "\nexport function register() {" + serverInit + "}\n";

function serverHook(source: string): string {
  if (source.includes(serverInit)) return source;
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  for (const node of ast.program.body) {
    if (!t.isExportNamedDeclaration(node)) continue;
    const fn = node.declaration;
    if (t.isFunctionDeclaration(fn) && fn.id?.name === "register") {
      const offset = fn.body.directives[fn.body.directives.length - 1]?.end ?? fn.body.start! + 1;
      return source.slice(0, offset) + serverInit + source.slice(offset);
    }
    if (t.isVariableDeclaration(fn)) {
      for (const declaration of fn.declarations) {
        const impl = declaration.init;
        if (!t.isIdentifier(declaration.id, {name: "register"}) ||
            !(t.isArrowFunctionExpression(impl) || t.isFunctionExpression(impl)) ||
            !t.isBlockStatement(impl.body)) continue;
        const directives = impl.body.directives;
        const offset = directives[directives.length - 1]?.end ?? impl.body.start! + 1;
        return source.slice(0, offset) + serverInit + source.slice(offset);
      }
    }
  }
  // Next loads the instrumentation module during startup. Keep aliased,
  // re-exported, and CommonJS hooks intact by initializing at module load.
  if (/\bregister\b|\bmodule\.exports\b/.test(source)) return source + serverInit;
  return source + registerHook;
}

async function nextHookPath(plan: NextPlan) {
  for (const ext of ["ts", "js"]) {
    const file = path.join(plan.agentParentDir, "instrumentation." + ext);
    if (await fileExists(file)) return file;
  }
  return path.join(plan.agentParentDir, "instrumentation." + (plan.isTs ? "ts" : "js"));
}

// Next keeps its generated hooks between dashboard sessions. Scope the
// persisted routing ID to this checkout so copied fixtures cannot inherit it.
function checkoutKey(root: string) {
  return digest(Buffer.from(realpathSync(root)));
}

export function installedNextProjectId(root: string): string | undefined {
  for (const base of [root, path.join(root, "src")]) {
    try {
      const marker = path.join(base, "codeIntusAgent", ".codeintus-files.json");
      const stat = lstatSync(marker);
      if (!stat.isFile() || stat.size > 64 * 1024) continue;
      const data = JSON.parse(readFileSync(marker, "utf8"));
      if (typeof data.projectId === "string" && /^[a-f0-9]{16}$/.test(data.projectId) &&
          data.checkout === checkoutKey(root)) return data.projectId;
    } catch { /* Unmanaged project or missing marker. */ }
  }
}

async function installNextAgent(targetDir: string, projectId: string): Promise<InstallResult> {
  const plan = await resolveNextPlan(targetDir);
  if (!plan) throw new Error("Next.js entry not found");
  const folder = path.join(plan.agentParentDir, "codeIntusAgent");
  const marker = path.join(folder, ".codeintus-files.json");
  const installed = await fileExists(marker);
  if (!installed && await fileExists(folder)) throw new Error("Existing codeIntusAgent directory: remove the previous agent before installation");
  const hook = await nextHookPath(plan);
  const before = async (file: string) => await fileExists(file) ? fs.readFile(file, "utf8") : null;
  const originalHook = await before(hook);
  const hookSource = originalHook ?? generatedHook;
  const newHook = serverHook(hookSource);
  const originalEntry = await before(plan.targetFile);
  const wrapper = "CodeIntusAgent." + (plan.isTs ? "tsx" : "jsx");
  const layout = plan.mode === "layout-client";
  const specifier = relImport(plan.targetFile, layout ? path.join(folder, "CodeIntusAgent") : folder);
  const line = (layout ? "import CodeIntusAgent from " : "import ") + JSON.stringify(specifier) + "; // codeintus agent";
  let entry = originalEntry ?? generatedHook;
  if (!entry.includes(line)) {
    // Insert an entire line before the first statement, after any directives.
    const ast = parse(entry, {sourceType: "module", plugins: ["typescript", "jsx"]});
    const offset = ast.program.body[0]?.start ?? entry.length;
    entry = entry.slice(0, offset) + line + "\n" + entry.slice(offset);
    if (layout) {
      const withChild = injectBodyChild(entry, "<CodeIntusAgent />");
      if (!withChild) throw new Error("Next.js layout has no body");
      entry = withChild;
    }
  }
  if (!installed) {
    const stage = await fs.mkdtemp(path.join(plan.agentParentDir, ".codeintus-stage-"));
    try {
      const port = process.env.PORT ?? "3333";
      await writeAgentFiles(stage, port, projectId, "nextjs");
      const generated = path.join(stage, "codeIntusAgent");
      await fs.writeFile(path.join(generated, "server.cjs"), await readAgentFile("server.cjs", port, projectId, "nextjs"));
      if (layout) await fs.writeFile(path.join(generated, wrapper), buildNextClientWrapper());
      const files = [...(await fs.readdir(generated)).filter(name => name !== "interceptors"),
        ...(await fs.readdir(path.join(generated, "interceptors"))).map(name => "interceptors/" + name)].sort();
      const hashes: Record<string,string> = {};
      for (const file of files) hashes[file] = digest(await fs.readFile(path.join(generated,file)));
      await fs.writeFile(path.join(generated, path.basename(marker)), JSON.stringify({
        hashes, projectId, checkout: checkoutKey(targetDir), entryCreated: originalEntry === null, hookCreated: originalHook === null,
        registerCreated: newHook === hookSource + registerHook,
      }));
      await fs.rename(generated, folder);
    } finally { await fs.rm(stage, { recursive: true, force: true }); }
  } else {
    const previous = await fs.readFile(marker, "utf8");
    const ownership = JSON.parse(previous);
    // Refresh dependencies before the entry point when upgrading a managed agent.
    for (const file of ["shared.js", "interceptors/consoleInterceptor.js", "interceptors/fetchInterceptor.js", "interceptors/xhrInterceptor.js",
      "interceptors/axiosCallSite.js", "interceptors/seoInspector.js", "server.cjs", "index.js"]) {
      const dest = path.join(folder, file);
      const current = await before(dest);
      if (current !== null && !ownership.hashes[file]) throw new Error("Cannot replace user-owned " + file);
      if (current !== null && digest(Buffer.from(current)) !== ownership.hashes[file]) continue;
      const port = process.env.PORT ?? "3333";
      const updated = file === "index.js"
        ? await generateAgentIndex(port, projectId, "nextjs")
        : await readAgentFile(file, port, projectId, "nextjs");
      if (updated === current) continue;
      await fs.writeFile(dest, updated);
      ownership.hashes[file] = digest(Buffer.from(updated));
    }
    ownership.projectId = projectId;
    ownership.checkout = checkoutKey(targetDir);
    const next = JSON.stringify(ownership);
    if (next !== previous) await fs.writeFile(marker, next);
  }
  if (newHook !== originalHook) await fs.writeFile(hook, newHook);
  if (entry !== originalEntry) await fs.writeFile(plan.targetFile, entry);
  return { success: true, alreadyInstalled: installed, projectKind: "nextjs", entryFile: plan.targetFile,
    agentFile: path.join(folder,"index.js"), strategy: "nextjs-" + (plan.mode === "pages-import" ? "pages" : plan.mode) };
}

async function removeLegacyNextAgent(plan: NextPlan): Promise<RemoveResult> {
  // Older installers left no ownership manifest. Only remove recognizable
  // template files and the exact legacy import from the supported entry.
  const folder = path.join(plan.agentParentDir, "codeIntusAgent");
  const index = path.join(folder, "index.js");
  const oldIndex = await fileExists(index) ? await fs.readFile(index,"utf8") : "";
  const endpoint = oldIndex.match(/createTreeViewerBridge\("([^"]+)", "([^"]+)"\)/);
  const legacyIndex = endpoint && digest(Buffer.from(oldIndex
    .replace(endpoint[0], 'createTreeViewerBridge("__PORT__", "__PROJECT_ID__")')
    .replace(" * " + endpoint[1] + " is replaced", " * __PORT__ is replaced")
    .replace(" * " + endpoint[2] + " is replaced", " * __PROJECT_ID__ is replaced"))) ===
    "bf25534ba793e2d6e4225e65ff5b5325721a442f5c14854761ce8c925e9b7954";
  if (!endpoint || !legacyIndex && oldIndex !== (await readAgentFile("index.js",endpoint[1],endpoint[2]))
      .split("__XHR_LINE__").join("setupXhrInterceptor(treeViewerBridge);")) {
    return {success:false, error:"Existing codeIntusAgent directory has no recognizable installer metadata"};
  }
  if (await fileExists(plan.targetFile)) {
    const source = await fs.readFile(plan.targetFile, "utf8");
    const cleaned = source.replace(/^(?:import CodeIntusAgent from |import )"[^"\n]*codeIntusAgent(?:\/CodeIntusAgent)?"; \/\/ codeintus agent\r?\n?/m, "")
      .replace("\n        <CodeIntusAgent />", "");
    if (source !== cleaned) await fs.writeFile(plan.targetFile, cleaned);
  }
  const interceptors = path.join(folder,"interceptors");
  for (const name of await fs.readdir(path.join(AGENT_SRC_DIR,"interceptors"))) {
    const candidate = path.join(interceptors,name);
    if (await fileExists(candidate) && await fs.readFile(candidate,"utf8") ===
        await readAgentFile("interceptors/" + name,endpoint[1],endpoint[2])) await fs.unlink(candidate);
  }
  for (const name of ["index.js","shared.js",".eslintrc.js","CodeIntusAgent.tsx","CodeIntusAgent.jsx"]) {
    const file = path.join(folder,name);
    if (!await fileExists(file)) continue;
    const source = await fs.readFile(file,"utf8");
    const legacyShared = name === "shared.js" && digest(Buffer.from(source
      .replace(" * " + endpoint[1] + " is replaced", " * __PORT__ is replaced")
      .replace(" * " + endpoint[2] + " is replaced", " * __PROJECT_ID__ is replaced"))) ===
      "ad6b6313e0f061f7b7a4249a4ef64047cc42f127712485227b577de60446bfa9";
    if (name === "index.js" || legacyShared ||
        source === buildNextClientWrapper() || source === "module.exports = { env: { es2020: true } };\n") await fs.unlink(file);
  }
  for (const dir of [interceptors,folder]) {
    if (await fileExists(dir) && !(await fs.readdir(dir)).length) await fs.rmdir(dir);
  }
  return {success:true,entryFile:plan.targetFile};
}

async function removeNextAgent(targetDir: string): Promise<RemoveResult> {
  const plan = await resolveNextPlan(targetDir);
  if (!plan) throw new Error("Next.js entry not found");
  const folder = path.join(plan.agentParentDir,"codeIntusAgent");
  const marker = path.join(folder,".codeintus-files.json");
  if (!await fileExists(marker)) {
    if (!await fileExists(folder)) return {success:true, entryFile:plan.targetFile};
    return removeLegacyNextAgent(plan);
  }
  // An existing empty register() looks identical to our generated function
  // after injection. Only remove the whole function when we own it.
  const {hashes, entryCreated, hookCreated, registerCreated = hookCreated} = JSON.parse(await fs.readFile(marker,"utf8"));
  for (const file of [plan.targetFile, await nextHookPath(plan)]) {
    if (!await fileExists(file)) continue;
    const src = await fs.readFile(file,"utf8");
    const result = file === plan.targetFile
      ? src.replace(/(?:import CodeIntusAgent from |import )"[^"\n]*codeIntusAgent(?:\/CodeIntusAgent)?"; \/\/ codeintus agent\n/, "").replace("\n        <CodeIntusAgent />","")
      : registerCreated && src.includes(registerHook)
        ? src.replace(registerHook, "")
        : src.replace(serverInit, "");
    if (result === src) continue;
    const created = file === plan.targetFile ? entryCreated : hookCreated;
    const remaining = created && result.startsWith(generatedHook) ? result.slice(generatedHook.length) : result;
    if (created && !remaining.trim()) await fs.unlink(file);
    else await fs.writeFile(file,remaining);
  }
  await removeManagedFiles(folder, marker, hashes);
  return {success:true, entryFile:plan.targetFile, agentFile: folder};
}

async function removeManagedFiles(folder: string, marker: string, hashes: Record<string,string>) {
  for (const [file, hash] of Object.entries(hashes)) {
    if (!/^(?:interceptors\/)?[\w.-]+\.(?:cjs|jsx?)$|^CodeIntusAgent\.tsx$/.test(file)) continue;
    const dest = path.join(folder,file);
    if (await fileExists(dest) && digest(await fs.readFile(dest)) === hash) await fs.unlink(dest);
  }
  await fs.unlink(marker);
  for (const dir of [path.join(folder,"interceptors"),folder]) {
    if (await fileExists(dir) && !(await fs.readdir(dir)).length) await fs.rmdir(dir);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 6 — apply plan (main export)
// ─────────────────────────────────────────────────────────────────────────────

export async function installAgent(targetDir: string, projectId: string): Promise<InstallResult> {
  try {
    // Next.js needs a browser-only client boundary — handled separately.
    if (await detectProjectKind(targetDir) === "nextjs") {
      return await installNextAgent(targetDir, projectId);
    }

    const { kind, plan } = await buildInstallPlan(targetDir);

    if (plan.strategy === "manual") {
      return { success: false, alreadyInstalled: false, projectKind: kind, strategy: "manual", error: plan.reason };
    }

    if (plan.strategy === "patch-html") {
      const publicDir  = path.dirname(plan.htmlFile);
      const bundleFile = path.join(publicDir, "codeIntusAgent.js");
      const port       = process.env.PORT ?? "3333";

      // Check if already installed
      const htmlSource     = await fs.readFile(plan.htmlFile, "utf-8");
      const alreadyInstalled = htmlSource.includes(`<script src="${plan.scriptSrc}"></script>`);

      const bundle = await buildHtmlAgentBundle(port, projectId);
      const previous = await fileExists(bundleFile) ? await fs.readFile(bundleFile, "utf8") : null;
      if (previous !== null && !isManagedBundle(previous) && previous !== bundle) {
        throw new Error("Cannot replace modified codeIntusAgent.js");
      }
      if (previous !== bundle) await fs.writeFile(bundleFile, bundle);

      // Patch index.html only if not already patched
      if (!alreadyInstalled) {
        await fs.writeFile(plan.htmlFile, patchHtmlFile(htmlSource, plan.scriptSrc), "utf-8");
      }

      return {
        success: true,
        alreadyInstalled,
        entryFile: plan.htmlFile,
        agentFile: bundleFile,
        projectKind: kind,
        strategy: "patch-html",
      };
    }

    // strategy === "inject-import"
    const targetFile = plan.targetFile;

    // Place the agent file at the project root (or src/ if entry is under src/).
    // Never place it inside app/ (expo-router would try to route it).
    const relToRoot = path.relative(targetDir, path.dirname(targetFile)).split(path.sep).join("/");
    const agentDir   = /^(?:src\/)?app(?:\/|$)/.test(relToRoot)
      // expo-router: entry is in app/ — put agent at project root instead
      ? targetDir
      : path.dirname(targetFile);

    const agentFile  = path.join(agentDir, "codeIntusAgent", "index.js");

    // Import path from the entry file to the agent folder's index
    let agentImportPath = AGENT_IMPORT_MARKER; // default: "./codeIntusAgent"
    if (agentDir !== path.dirname(targetFile)) {
      // entry is in app/, agent is at root → relative path from entry to root
      const rel = path.relative(path.dirname(targetFile), agentDir).split(path.sep).join("/");
      agentImportPath = (rel.startsWith(".") ? rel : "./" + rel) + "/codeIntusAgent";
    }

    const entrySource = await fs.readFile(targetFile, "utf-8");
    const alreadyInstalled = entrySource.includes(`import "${agentImportPath}"; // codeintus agent`);

    await writeAgentFiles(agentDir, process.env.PORT ?? "3333", projectId, kind);

    // Only inject the import if it's not there yet.
    if (!alreadyInstalled) {
      await fs.writeFile(targetFile, injectImportAst(entrySource, agentImportPath), "utf-8");
    }

    return { success: true, alreadyInstalled, entryFile: targetFile, agentFile, projectKind: kind, strategy: plan.strategy };

  } catch (err) {
    return { success: false, alreadyInstalled: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public helper used by status route
// ─────────────────────────────────────────────────────────────────────────────

export async function findEntryFile(targetDir: string): Promise<string | null> {
  if (await detectProjectKind(targetDir) === "nextjs") {
    return (await resolveNextPlan(targetDir))?.targetFile ?? null;
  }
  const { plan } = await buildInstallPlan(targetDir);
  if (plan.strategy === "inject-import") return plan.targetFile;
  if (plan.strategy === "patch-html")    return plan.htmlFile;
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// removeAgent — удаляет агент из проекта
// ─────────────────────────────────────────────────────────────────────────────

export interface RemoveResult {
  success: boolean;
  entryFile?: string;
  agentFile?: string;
  error?: string;
}

export async function removeAgent(targetDir: string): Promise<RemoveResult> {
  try {
    if (await detectProjectKind(targetDir) === "nextjs") {
      return await removeNextAgent(targetDir);
    }

    const { plan } = await buildInstallPlan(targetDir);

    // ── patch-html case ───────────────────────────────────────────────────────
    if (plan.strategy === "patch-html") {
      const publicDir  = path.dirname(plan.htmlFile);
      const bundleFile = path.join(publicDir, "codeIntusAgent.js");

      const html = await fs.readFile(plan.htmlFile, "utf8");
      const tag = `<script src="${plan.scriptSrc}"></script>`;
      const cleaned = html.replace(`  ${tag}\n`, "").replace(`\n${tag}\n`, "");
      if (cleaned !== html) {
        await fs.writeFile(plan.htmlFile, cleaned);
        if (await fileExists(bundleFile) && isManagedBundle(await fs.readFile(bundleFile, "utf8"))) {
          await fs.unlink(bundleFile);
        }
      }

      return { success: true, entryFile: plan.htmlFile, agentFile: bundleFile };
    }

    // ── inject-import case ────────────────────────────────────────────────────
    const entryFile = plan.strategy === "inject-import" ? plan.targetFile : null;

    if (!entryFile) {
      return { success: false, error: "Entry file not found" };
    }

    const source = await fs.readFile(entryFile, "utf-8");

    const cleaned = source.replace(/(?:^import "[^"\n]*codeIntusAgent"; \/\/ codeintus agent\n?|\nimport "[^"\n]*codeIntusAgent"; \/\/ codeintus agent)/, "");
    if (cleaned === source) return { success: true, entryFile };
    await fs.writeFile(entryFile, cleaned);

    // Ищем папку агента (может быть в той же папке что entry, или в корне проекта)
    const agentDirCandidates = [
      path.join(path.dirname(entryFile), "codeIntusAgent"),
      path.join(targetDir, "codeIntusAgent"),
    ];

    let deletedAgentFile: string | undefined;
    for (const candidate of agentDirCandidates) {
      if (await fileExists(candidate)) {
        const marker = path.join(candidate, ".codeintus-files.json");
        if (await fileExists(marker)) {
          const { hashes } = JSON.parse(await fs.readFile(marker, "utf8"));
          await removeManagedFiles(candidate, marker, hashes);
        } else {
          // Legacy installation without a per-file manifest.
          await fs.rm(candidate, { recursive: true, force: true });
        }
        deletedAgentFile = candidate;
        break;
      }
    }

    // Обратная совместимость: старый монолитный файл codeIntusAgent.ts
    if (!deletedAgentFile) {
      const legacyCandidates = [
        path.join(path.dirname(entryFile), "codeIntusAgent.ts"),
        path.join(targetDir, "codeIntusAgent.ts"),
      ];
      for (const candidate of legacyCandidates) {
        if (await fileExists(candidate)) {
          await fs.unlink(candidate);
          deletedAgentFile = candidate;
          break;
        }
      }
    }

    return { success: true, entryFile, agentFile: deletedAgentFile };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent source location
//
// In production: __dirname = server/dist/utils/agent/
//                pkg root  = ../../../../   → codeIntusAgent-dist/ at root
// In dev (ts-node): __dirname = server/src/utils/agent/
//                   pkg root  = ../../../../   → codeIntusAgent-dist/ at root (if built)
//                   fallback to codeIntusAgent/ for hot reload
// ─────────────────────────────────────────────────────────────────────────────

const AGENT_SRC_DIR = path.resolve(__dirname, "../../../../codeIntusAgent-dist");

// ─── Read agent source file and apply substitutions ──────────────────────────
// Agent files are pre-compiled from TypeScript to clean JavaScript via tsc.

async function readAgentFile(
  relativePath: string,
  port: string,
  projectId: string,
  kind?: ProjectKind,
): Promise<string> {
  // codeIntusAgent-dist/ contains .js files compiled from .ts sources
  const jsPath = relativePath.replace(/\.ts$/, ".js");
  const fullPath = path.join(AGENT_SRC_DIR, jsPath);
  let src = await fs.readFile(fullPath, "utf-8");
  if (kind === "nextjs") src = src.split("__CODEINTUS_FRAMEWORK__").join("next");
  src = src.split("__PORT__").join(port);
  src = src.split("__PROJECT_ID__").join(projectId);
  return src;
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent source — modular architecture
//
// Reads from codeIntusAgent-dist/ at package root and writes to target project:
//   shared.ts/js
//   interceptors/consoleInterceptor.ts/js
//   interceptors/errorInterceptor.ts/js
//   interceptors/fetchInterceptor.ts/js
//   interceptors/xhrInterceptor.ts/js
//   index.ts/js   (with __PORT__ and __XHR_LINE__ substituted)
// ─────────────────────────────────────────────────────────────────────────────

async function generateAgentIndex(port: string, projectId: string, kind: ProjectKind): Promise<string> {
  const xhrLine = kind === "expo" || kind === "react-native"
    ? "setupXhrInterceptor(treeViewerBridge); // React Native uses XHR under the hood"
    : "setupXhrInterceptor(treeViewerBridge);";
  return (await readAgentFile("index.ts", port, projectId)).split("__XHR_LINE__").join(xhrLine);
}

async function writeAgentFiles(
  agentParentDir: string,
  serverPort: string,
  projectId: string,
  kind: ProjectKind,
): Promise<void> {
  const agentDir        = path.join(agentParentDir, "codeIntusAgent");
  const interceptorsDir = path.join(agentDir, "interceptors");

  const marker = path.join(agentDir, ".codeintus-files.json");
  const managed = kind !== "nextjs";
  const previous = managed && await fileExists(marker) ? await fs.readFile(marker, "utf8") : null;
  const hashes: Record<string, string> = previous ? JSON.parse(previous).hashes : {};
  await fs.mkdir(interceptorsDir, { recursive: true });
  async function write(file: string, content: string) {
    const dest = path.join(agentDir, file);
    if (await fileExists(dest)) {
      const current = await fs.readFile(dest);
      if (current.equals(Buffer.from(content))) {
        hashes[file] = digest(current);
        return;
      }
      if (hashes[file] !== digest(current)) {
        if (!hashes[file]) throw new Error("Cannot replace user-owned " + file);
        return;
      }
    }
    await fs.writeFile(dest, content);
    hashes[file] = digest(Buffer.from(content));
  }
  await write("shared.js", await readAgentFile("shared.ts", serverPort, projectId, kind));

  // interceptors (core required set + any additional compiled interceptors in AGENT_SRC_DIR/interceptors)
  const requiredInterceptors = [
    "axiosCallSite.js",
    "consoleInterceptor.js",
    "errorInterceptor.js",
    "fetchInterceptor.js",
    "xhrInterceptor.js",
  ];
  const srcInterceptorsDir = path.join(AGENT_SRC_DIR, "interceptors");
  let discoveredInterceptors: string[] = [];
  try {
    discoveredInterceptors = (await fs.readdir(srcInterceptorsDir)).filter((f) => f.endsWith(".js"));
  } catch {
    discoveredInterceptors = [];
  }
  const interceptorFiles = Array.from(new Set([...requiredInterceptors, ...discoveredInterceptors]));
  for (const fileName of interceptorFiles.sort()) {
    const file = "interceptors/" + fileName;
    await write(file, await readAgentFile(file, serverPort, projectId));
  }
  await write("index.js", await generateAgentIndex(serverPort, projectId, kind));
  await write(".eslintrc.js", "module.exports = { env: { es2020: true } };\n");
  const next = JSON.stringify({ hashes });
  if (managed && next !== previous) await fs.writeFile(marker, next);
}

function isManagedBundle(source: string): boolean {
  const match = /\/\/ codeintus sha256: ([a-f0-9]{64})\n$/.exec(source);
  return !!match && digest(Buffer.from(source.slice(0, match.index))) === match[1];
}

/** Insert <script src="..."> just before </body> (or </head> as fallback). */
function patchHtmlFile(html: string, scriptSrc: string): string {
  const tag = `<script src="${scriptSrc}"></script>`;
  if (html.includes(tag)) return html; // idempotent
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `  ${tag}\n$&`);
  }
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `  ${tag}\n$&`);
  }
  // No recognisable tags — just append
  return html + `\n${tag}\n`;
}


/** Build a self-contained IIFE bundle for plain-HTML projects by reading agent sources from disk. */
async function buildHtmlAgentBundle(serverPort: string, projectId: string): Promise<string> {
  const read = (rel: string) => readAgentFile(rel, serverPort, projectId);

  const shared   = await read("shared.ts");
  const axiosCs_ = await read("interceptors/axiosCallSite.ts");
  const console_ = await read("interceptors/consoleInterceptor.ts");
  const error_   = await read("interceptors/errorInterceptor.ts");
  const fetch_   = await read("interceptors/fetchInterceptor.ts");
  const xhr_     = await read("interceptors/xhrInterceptor.ts");
  const seo = await read("interceptors/seoInspector.ts");

  // Convert ESM exports to local variable assignments for IIFE context
  const strip = (src: string) =>
    src
      .replace(/^export\s+function\s+/gm, "function ")
      .replace(/^export\s+(const|let|var)\s+/gm, "$1 ")
      .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
      .replace(/^export\s+\{\s*\};\s*$/gm, "");

  const bundle = `/**
 * codeintus debug agent — standalone bundle (auto-generated, do not edit).
 * Injected into public/index.html via <script src="/codeIntusAgent.js">.
 */
(function () {
  'use strict';

${strip(shared)}

  const _bridge = createTreeViewerBridge("${serverPort}", "${projectId}");
  (function () {
${strip(seo)}
    setupSeoInspector(_bridge);
  })();
  (function () {
${strip(console_)}
    setupConsoleInterceptor(_bridge);
  })();
  (function () {
${strip(error_)}
    setupErrorInterceptor(_bridge);
  })();
  (function () {
${strip(fetch_)}
    setupFetchInterceptor(_bridge);
  })();
  (function () {
${strip(xhr_)}
    setupXhrInterceptor(_bridge);
  })();
  (function () {
${strip(axiosCs_)}
    setupAxiosCallSiteInstrumentation(_bridge);
  })();
})();
`;
  return bundle + "// codeintus sha256: " + digest(Buffer.from(bundle)) + "\n";
}

export {};
