#!/usr/bin/env node

const { spawn, execSync, execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs   = require('fs');

// ── ANSI helpers ──────────────────────────────────────────────────────────────
const c = {
  reset:   '\x1b[0m',
  dim:     '\x1b[2m',
  bold:    '\x1b[1m',
  cyan:    '\x1b[36m',
  green:   '\x1b[32m',
  yellow:  '\x1b[33m',
  red:     '\x1b[31m',
  white:   '\x1b[97m',
  gray:    '\x1b[90m',
  blue:    '\x1b[34m',
  magenta: '\x1b[35m',
  // Neon/futuristic colors
  neonCyan:    '\x1b[96m',
  neonMagenta: '\x1b[95m',
  neonGreen:   '\x1b[92m',
  neonPurple:  '\x1b[38;5;141m',
  neonPink:    '\x1b[38;5;213m',
  neonBlue:    '\x1b[38;5;117m',
  deepPurple:  '\x1b[38;5;93m',
  electricBlue:'\x1b[38;5;81m',
  bg: {
    cyan:   '\x1b[46m',
    green:  '\x1b[42m',
    blue:   '\x1b[44m',
    magenta:'\x1b[45m',
  }
};

const rich = process.stdout.isTTY && process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb';
if (!rich) {
  for (const key of Object.keys(c)) if (typeof c[key] === 'string') c[key] = '';
}

const box = {
  tl: '╭', tr: '╮', bl: '╰', br: '╯',
  h: '─', v: '│',
  dot: '●', arrow: '➜', check: '✓', cross: '✗',
  rocket: '🚀', folder: '📁', link: '🔗', eye: '👁️'
};

const spinner = {
  frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  current: 0,
  get() {
    this.current = (this.current + 1) % this.frames.length;
    return this.frames[this.current];
  }
};

const checkout = fs.existsSync(path.join(__dirname, '../scripts/build-core.js'));
const noBrowser = process.env.CODEINTUS_NO_OPEN === '1';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  process.stderr.write('CodeIntus requires Node.js 22.12 or newer. Use Node.js 24 LTS.\n');
  process.exit(1);
}

function requireCheckout() {
  if (!checkout) throw new Error('Development builds require a source checkout. Reinstall the complete CodeIntus package to run the dashboard.');
}

// ── Args ──────────────────────────────────────────────────────────────────────
const args      = process.argv.slice(2);

if (args[0] === 'skill') {
  const skillCliDist = path.join(__dirname, '../server/dist/skills/skillCli.js');
  if (!fs.existsSync(skillCliDist)) {
    requireCheckout();
    try {
      execSync('npm run build:server', { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
    } catch {
      process.stderr.write(`\n  ${c.red}✗${c.reset}  failed to build CodeIntus Skill CLI\n\n`);
      process.exit(1);
    }
  }
  const { runSkillCli } = require(skillCliDist);
  runSkillCli(args.slice(1), process.cwd())
    .then((code) => process.exit(code))
    .catch((err) => {
      process.stderr.write(`\n  ${c.red}✗${c.reset}  ${err instanceof Error ? err.message : String(err)}\n\n`);
      process.exit(1);
    });
  return;
}

const socialOnly = args.includes('--social-preview');
const devMode   = !socialOnly && args.includes('--dev');
const showHelp  = args.includes('--help') || args.includes('-h');
const targetArg = args.find(a => !a.startsWith('-'));
const ROOT      = targetArg ? path.resolve(targetArg) : process.cwd();
const PORT      = parseInt(process.env.PORT || '3333', 10);

// ── Validate target dir ───────────────────────────────────────────────────────
if (showHelp) {
  process.stdout.write([
    '',
    `  ${c.cyan}${c.bold}CodeIntus${c.reset}  — live file tree, code viewer & project intelligence`,
    '',
    `  ${c.bold}Usage${c.reset}`,
    `    codeintus [path]          start for the given project directory`,
    `    codeintus .               start for the current directory`,
    `    codeintus --social-preview  open Social Preview Checker without a project`,
    `    codeintus --dev           start in development mode`,
    `    codeintus skill <cmd>     generate, install, update, status, uninstall Skills`,
    `    codeintus --help          show this help`,
    '',
    `  ${c.bold}Env vars${c.reset}`,
    `    PORT=4444 codeintus .     override default port (3333)`,
    '',
    `  ${c.bold}Examples${c.reset}`,
    `    npx codeintus .`,
    `    npx codeintus ~/projects/my-app`,
    `    PORT=4000 codeintus .`,
    '',
  ].join('\n') + '\n');
  process.exit(0);
}

if (!socialOnly && !fs.statSync(ROOT, { throwIfNoEntry: false })?.isDirectory()) {
  process.stderr.write(`\n  ${c.red}✗${c.reset}  Directory not found: ${ROOT}\n\n`);
  process.exit(1);
}

// ── Print header ──────────────────────────────────────────────────────────────
// Leave the last column free so the terminal doesn't wrap at the right edge.
function columns() {
  return Math.max(1, (process.stdout.columns || 80) - 1);
}

// Budget two cells for non-Latin glyphs, keeping joined emoji together.
function fitName(name, limit, tail = false) {
  const clean = name.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  if (limit <= 0) return '';
  if (/^[\x20-\x7e]*$/.test(clean) && clean.length <= limit) return clean;
  const chars = Array.from(new Intl.Segmenter().segment(clean), part => part.segment);
  if (tail) chars.reverse();
  const kept = [];
  let cells = 0;
  for (const ch of chars) {
    const size = /^[\x20-\x7e\u00c0-\u052f]$/.test(ch) ? 1 : 2;
    if (cells + size > limit) {
      if (cells === limit) kept.pop();
      kept.push('…');
      break;
    }
    kept.push(ch);
    cells += size;
  }
  return (tail ? kept.reverse() : kept).join('');
}

function printHeader(port) {
  const width = columns();
  const url = `http://localhost:${port}`;
  const project = socialOnly ? 'Social Preview Checker' : path.basename(ROOT);
  const mode = devMode ? 'development' : 'production';
  const version = 'v' + getVersion();
  const tagline = 'Understand your code from within.';
  const title = `${c.bold}${c.neonCyan}CodeIntus${c.reset}`;
  const muted = text => c.dim + text + c.reset;

  const indent = width >= 28 ? '  ' : '';
  const lines = [];

  // Only send inline image escapes to terminals that support the iTerm protocol.
  const inline = rich && width >= 35 && !process.env.TMUX && !process.env.STY &&
    ['iTerm.app', 'WezTerm'].includes(process.env.TERM_PROGRAM);
  const icon = path.join(__dirname, '../client/dist/assets/apple-touch-icon.png');
  const image = inline && fs.existsSync(icon);
  if (image) {
    const png = fs.readFileSync(icon).toString('base64');
    lines.push(`\x1b]1337;File=inline=1;width=10;height=auto;preserveAspectRatio=1:${png}\x07`, '');
  }

  // A monospace mark stays sharp even with custom fonts and line spacing.
  const wide = rich && !image && width >= 53;
  const mark = wide ? [
    '   _____   ',
    '  /     \\  ',
    ' /       \\ ',
    '|   </>   |',
    ' \\       / ',
    '  \\_____/  ',
  ] : [];
  const room = width - indent.length - (wide ? 14 : 0);
  const address = room >= url.length ? url : room >= 15 ? `localhost:${port}` : `:${port}`;
  const link = c.neonCyan + address + c.reset;
  const prefix = !image && !wide && room >= 16 ? '</>  ' : '';
  const suffix = room >= prefix.length + 11 + version.length ? '  ' + muted(version) : '';
  const info = [prefix + title + suffix];
  if (room >= tagline.length) info.push(muted(tagline));
  if (room >= 10 + url.length) {
    info.push('', muted('Project   ') + fitName(project, room - 10),
      muted('Local     ') + link, muted('Mode      ') + mode);
  } else {
    info.push(fitName(project, room), link, room >= mode.length ? mode : mode.slice(0, 3));
  }
  info.forEach((line, i) => {
    const left = wide ? (i < 3 ? c.neonCyan : c.neonBlue) + mark[i] + c.reset + '   ' : '';
    lines.push(indent + left + line);
  });
  process.stdout.write('\n' + lines.join('\n') + '\n\n');
}

function getVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
    return pkg.version || 'unknown';
  } catch { return 'unknown'; }
}

// ── Find free port ────────────────────────────────────────────────────────────
async function getFreePort(preferred) {
  const { default: getPort } = await import('get-port');
  const free = await getPort({ port: preferred });
  if (free !== preferred) {
    process.stdout.write(
      `  ${c.yellow}⚠${c.reset}  port ${preferred} busy — using ${c.cyan}${free}${c.reset}\n\n`
    );
  }
  return free;
}

// ── HTTP readiness probe ──────────────────────────────────────────────────────
function probeHttpOnce(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForHttpReady(url, { isCancelled, timeoutMs = 30000, pollIntervalMs = 40 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isCancelled?.()) return false;
    if (await probeHttpOnce(url)) return true;
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
  return false;
}

// ── Production ────────────────────────────────────────────────────────────────
async function startProd() {
  const distEntry = path.join(__dirname, socialOnly ? '../server/dist/socialServer.js' : '../server/dist/index.js');

  if (!fs.existsSync(distEntry)) {
    requireCheckout();
    process.stdout.write(`  ${c.yellow}↳${c.reset}  first run — building CodeIntus...\n`);
    process.stdout.write(`  ${c.dim}  (this only happens once)${c.reset}\n\n`);
    try {
      execSync('npm run build', { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
      process.stdout.write('\n');
    } catch {
      process.stderr.write(`\n  ${c.red}✗${c.reset}  build failed\n\n`);
      process.exit(1);
    }
  }

  const port = await getFreePort(PORT);
  printHeader(port);

  const server = spawn(process.execPath, socialOnly ? [distEntry] : [distEntry, '--local-dashboard'], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
    env: { ...process.env, ...(socialOnly ? {} : { WORKING_DIR: ROOT }), PORT: String(port) },
  });

  // Forward server stdout — filter noise, format nicely
  let serverReady = false;
  let watchingShown = false;
  let spinnerInterval = null;

  const showSpinner = (text) => {
    if (!rich) return;
    if (spinnerInterval) clearInterval(spinnerInterval);
    spinnerInterval = setInterval(() => {
      if (columns() < text.length + 5) return;
      if (process.stdout.clearLine) process.stdout.clearLine(0);
      if (process.stdout.cursorTo) process.stdout.cursorTo(2);
      process.stdout.write(`${c.neonCyan}${spinner.get()}${c.reset}  ${c.dim}${text}${c.reset}`);
    }, 80);
  };

  const stopSpinner = () => {
    if (spinnerInterval) {
      clearInterval(spinnerInterval);
      spinnerInterval = null;
      if (process.stdout.clearLine) process.stdout.clearLine(0);
      if (process.stdout.cursorTo) process.stdout.cursorTo(0);
    }
  };

  showSpinner('Starting server...');

  server.stdout.on('data', (data) => {
    const lines = data.toString().split('\n').filter(l => l.trim());
    for (const line of lines) {
      if (line.includes('[dotenv') || line.includes('tip:')) continue;
      if (line.includes('running on') || line.includes('ready on')) {
        if (!serverReady) {
          serverReady = true;
          stopSpinner();
          const launching = !noBrowser && columns() >= 43 ? `  ${c.electricBlue}${box.arrow}${c.reset}  ${c.dim}launching browser...${c.reset}` : '';
          process.stdout.write(`  ${c.neonGreen}${c.bold}${box.check}${c.reset}  Server ready${launching}\n`);
          if (!socialOnly) showSpinner('Initializing watcher...');
        }
        continue;
      }
      if (line.includes('Watching:')) {
        if (!watchingShown) {
          watchingShown = true;
          stopSpinner();
          const dir = line.split('Watching:')[1]?.trim();
          const width = columns();
          const shortDir = fitName(dir || ROOT, width - 15, true);
          process.stdout.write(`  ${c.neonGreen}${c.bold}${box.check}${c.reset}  Watching  ${c.neonPurple}${shortDir}${c.reset}\n\n`);
        }
        continue;
      }
      if (line.includes('WebSocket') || line.includes('Debug hub')) continue;
      stopSpinner();
      process.stdout.write(`  ${c.dim}${box.dot} ${line}${c.reset}\n`);
    }
  });

  server.stderr.on('data', (data) => {
    const lines = data.toString().split('\n').filter(l => l.trim());
    for (const line of lines) {
      if (line.includes('[dotenv')) continue;
      process.stderr.write(`  ${c.red}${c.bold}${box.cross}${c.reset}  ${line}\n`);
    }
  });

  let browserCancelled = false;
  let browserOpened = false;
  const openWhenReady = async () => {
    const ready = await waitForHttpReady(`http://127.0.0.1:${port}/${socialOnly ? "social-preview" : "api/project-id"}`, {
      isCancelled: () => browserCancelled,
    });
    if (!ready || browserCancelled || browserOpened) return;
    browserOpened = true;
    const { default: open } = await import('open');
    await open(`http://localhost:${port}`);
  };
  if (!noBrowser) void openWhenReady().catch(err => console.warn('Open the dashboard manually:', err.message));

  server.on('error', (err) => {
    browserCancelled = true;
    stopSpinner();
    process.stderr.write(`\n  ${c.red}✗${c.reset}  ${err.message}\n\n`);
    process.exit(1);
  });

  server.on('exit', (code) => {
    browserCancelled = true;
    stopSpinner();
    process.exit(code ?? 1);
  });

  const stop = () => {
    if (browserCancelled) return;
    browserCancelled = true;
    stopSpinner();
    const timeout = setTimeout(() => server.kill('SIGKILL'), 5000);
    timeout.unref();
    server.once('exit', () => clearTimeout(timeout));
    if (server.connected) server.send('shutdown', err => { if (err) server.kill(); });
    else server.kill();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.send) {
    process.on('disconnect', stop);
    process.on('message', message => { if (message === 'shutdown') stop(); });
  }
}

// ── Dev ───────────────────────────────────────────────────────────────────────
async function startDev() {
  requireCheckout();
  execFileSync(process.execPath, [path.join(__dirname, '../scripts/ensure-core.js'), '--dev'], {
    cwd: path.join(__dirname, '..'), stdio: 'inherit',
  });

  const port = await getFreePort(PORT);
  printHeader(port);

  const serverPath = path.join(__dirname, '../server');
  const clientPath = path.join(__dirname, '../client');

  // Run JS entry points directly. Windows .cmd shims require a shell.

  const server = spawn(process.execPath, ['node_modules/ts-node-dev/lib/bin.js', '--respawn', '--exit-child', '--transpile-only', 'src/index.ts'], {
    cwd: serverPath,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WORKING_DIR: ROOT, PORT: String(port), NODE_ENV: process.env.NODE_ENV || 'development' },
  });

  const client = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
    cwd: clientPath,
    env: { ...process.env, CODEINTUS_DEV_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const prefix = (tag, col) => (data) => {
    data.toString().split('\n').filter(l => l.trim()).forEach(line => {
      if (line.includes('[dotenv')) return;
      process.stdout.write(`  ${col}${c.bold}${tag}${c.reset}  ${c.dim}${line}${c.reset}\n`);
    });
  };

  server.stdout.on('data', prefix('srv', c.green));
  server.stderr.on('data', prefix('srv', c.red));
  client.stdout.on('data', prefix('ui ', c.cyan));
  client.stderr.on('data', prefix('ui ', c.red));

  server.on('error', (err) => { process.stderr.write(`\n  ${c.red}✗  server: ${err.message}${c.reset}\n`); process.exit(1); });
  client.on('error', (err) => { process.stderr.write(`\n  ${c.red}✗  client: ${err.message}${c.reset}\n`); process.exit(1); });

  let devBrowserCancelled = false;
  if (!noBrowser) void waitForHttpReady('http://127.0.0.1:5173/', {
    isCancelled: () => devBrowserCancelled,
    pollIntervalMs: 100,
  }).then(async (ready) => {
    if (!ready || devBrowserCancelled) return;
    const { default: open } = await import('open');
    open('http://localhost:5173');
  });

  const stopDev = () => {
    if (devBrowserCancelled) return;
    devBrowserCancelled = true;
    process.stdout.write(`\n  ${c.dim}${box.dot} Shutting down gracefully...${c.reset}\n\n`);
    server.kill();
    client.kill();
  };
  process.on('SIGINT', stopDev);
  process.on('SIGTERM', stopDev);
  for (const child of [server, client]) {
    child.once('exit', code => {
      if (!devBrowserCancelled) {
        process.exitCode = code ?? 1;
        stopDev();
      }
    });
  }
}

// ── Run ───────────────────────────────────────────────────────────────────────
if (devMode) {
  startDev().catch(err => { console.error(err); process.exit(1); });
} else {
  startProd().catch(err => { console.error(err); process.exit(1); });
}
