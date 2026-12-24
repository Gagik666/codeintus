'use strict';

// Exercise only files installed from the tarball, including the installed CLI shim.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID, createHash } = require('node:crypto');
const { once } = require('node:events');
const { execFileSync, fork, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const tar = fs.realpathSync(process.argv[2]);
const manager = process.argv[3] || 'npm';
const expected = process.argv[4];
if (expected && !expected.startsWith('--')) {
  const checksum = fs.readFileSync(path.join(path.dirname(tar), 'SHA256SUMS'), 'utf8').split(' ')[0];
  assert.equal(createHash('sha256').update(fs.readFileSync(tar)).digest('hex'), checksum);
}
const windows = process.platform === 'win32';
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codeintus-pack-')));
const pkg = path.join(root, 'node_modules/codeintus');
const project = path.join(root, 'Demo Ω');
const main = path.join(project, 'src/main.js');
const token = randomUUID();
const binDir = path.join(root, 'tools');
const env = { ...process.env, CODEINTUS_RUNTIME_DIR: path.join(root, 'runtime'),
  CODEINTUS_DATA_DIR: path.join(root, 'data'), CODEINTUS_LOCAL_API_TOKEN: token,
  CODEINTUS_NO_OPEN: '1', NODE_PATH: '', NODE_OPTIONS: '', NO_COLOR: '1' };
for (const key of Object.keys(env)) {
  if (/^(path|cargo.*|rust.*|npm_config_prefix)$/i.test(key)) delete env[key];
}
env.PATH = windows ? [path.dirname(process.execPath), path.join(process.env.SystemRoot, 'System32')].join(';') : binDir;

function manage(install) {
  const npm = process.env.npm_execpath || path.resolve(path.dirname(process.execPath),
    windows ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
  const isNpm = manager === 'npm';
  const args = isNpm ? [npm, install ? 'install' : 'uninstall', '--no-fund', '--no-audit', '--fetch-retries=1']
    : [install ? 'add' : 'remove'];
  execFileSync(isNpm ? process.execPath : path.resolve(manager), [...args, ...(install ? ['--ignore-scripts'] : []), install ? tar : 'codeintus'],
    { cwd: root, env, stdio: 'inherit', timeout: 180000 });
}

async function until(fn, label, timeout = 30000) {
  const end = Date.now() + timeout;
  let error;
  while (Date.now() < end) {
    try { if (await fn()) return; } catch (e) { error = e; }
    await delay(150);
  }
  throw new Error('Timed out waiting for ' + label, { cause: error });
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function smoke() {
  fs.mkdirSync(binDir);
  if (!windows) {
    fs.symlinkSync(process.execPath, path.join(binDir, 'node'));
    // pnpm's POSIX bin shim uses standard shell utilities.
    for (const name of ['dirname', 'uname', 'sed']) {
      const source = ['/usr/bin/', '/bin/'].map(dir => dir + name).find(file => fs.existsSync(file));
      if (source) fs.symlinkSync(source, path.join(binDir, name));
    }
  }
  for (const exe of ['rustc', 'cargo']) {
    assert.equal(spawnSync(exe, ['--version'], { env }).error?.code, 'ENOENT');
  }
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true,"name":"pack-test"}');
  manage(true);
  const CLI = path.join(pkg, 'bin/cli.js');
  const shim = path.join(root, 'node_modules/.bin/codeintus');
  const help = execFileSync(windows ? process.env.ComSpec : shim,
    windows ? ['/d', '/c', 'node_modules\\.bin\\codeintus.cmd --help'] : ['--help'],
    { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  assert.match(help, /CodeIntus/);
  const loader = path.join(pkg, 'native/loader.cjs');
  execFileSync(process.execPath, ['-e',
    'const c=require(process.argv[1]);console.log(process.version,c.hostTarget(),c.load().getCoreInfo().engine)', loader],
    { cwd: root, env, stdio: 'inherit' });
  // Keep the addon in a subprocess so uninstall can remove the DLL on Windows.
  if (expected && !expected.startsWith('--')) {
    const selected = execFileSync(process.execPath, ['-p', 'require(process.argv[1]).hostTarget()', loader],
      { cwd: root, env, encoding: 'utf8' });
    assert.equal(selected.trim(), expected);
  }
  fs.mkdirSync(path.dirname(main), { recursive: true });
  fs.writeFileSync(path.join(project, 'package.json'), '{"name":"demo","type":"module","dependencies":{"vite":"6"}}');
  fs.writeFileSync(path.join(project, 'src/value.js'), 'export const value = "demo";\n');
  const entry = 'import { value } from "./value.js";\nconsole.log(value);\n';
  fs.writeFileSync(main, entry);
  const demo = http.createServer((req, res) => res.end('demo'));
  const demoUrl = 'http://127.0.0.1:' + await listen(demo);
  const probe = http.createServer();
  env.PORT = String(await listen(probe));
  await new Promise(resolve => probe.close(resolve));
  const base = 'http://127.0.0.1:' + env.PORT;
  const cli = fork(CLI, [project], { cwd: root, env, silent: true });
  const exited = once(cli, 'exit');
  cli.stdout.pipe(process.stdout);
  cli.stderr.pipe(process.stderr);
  const sockets = [];
  let agent, browser;
  async function connect(route) {
    const socket = new WebSocket(base.replace('http:', 'ws:') + route);
    sockets.push(socket);
    const events = [];
    socket.onmessage = msg => events.push(msg.data);
    await once(socket, 'open', { signal: AbortSignal.timeout(8000) });
    return events;
  }
  async function json(route, method = 'GET') {
    const response = await fetch(base + '/api/' + route, { method, signal: AbortSignal.timeout(5000),
      headers: { origin: base, authorization: 'Bearer ' + token } });
    assert.equal(response.status, 200, route + ' status ' + response.status);
    return response.json();
  }
  try {
    await until(async () => (await json('project-id')).projectId, 'dashboard');
    const html = await (await fetch(base)).text();
    const asset = html.match(/src="([^"]+\.js)"/)?.[1];
    assert.ok(asset && (await fetch(new URL(asset, base))).ok, 'dashboard bundle');
    const id = (await json('projects/active')).activeProjectId;
    const prefix = 'projects/' + id;
    await until(async () => {
      const s = await json(prefix + '/indexing/status');
      return s.overallStatus === 'ready' && s.completedStages === s.totalStages && s.totalStages > 0;
    }, 'indexing');
    const graph = await json(prefix + '/graph/overview');
    assert.ok(graph.nodes?.length && graph.edges?.length, 'graph: ' + Object.keys(graph));
    console.log('Index ready, graph nodes/edges', graph.nodes.length, graph.edges.length);
    const changes = await connect('/ws');
    fs.appendFileSync(main, '// changed\n');
    await until(() => changes.some(s => /file_changed|tree_patch|tree_resync/.test(s) && s.includes('main.js')), 'watcher');
    assert.match((await json('file?path=src%2Fmain.js')).content, /changed/);
    const nested = path.join(project, 'new folder');
    fs.mkdirSync(nested);
    await until(() => changes.some(s => s.includes('new folder')), 'new directory');
    fs.writeFileSync(path.join(nested, 'nested.js'), 'export const nested = true;');
    await until(() => changes.some(s => s.includes('nested.js')), 'new subdirectory watch');
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'sample.txt'), 'outside fixture');
    fs.symlinkSync(outside, path.join(project, 'link'), windows ? 'junction' : 'dir');
    assert.equal((await fetch(base + '/api/file?path=link%2Fsample.txt')).status, 403);
    const before = fs.readFileSync(main, 'utf8');
    const result = await json('agent/install', 'POST');
    assert.ok(result.success, result.error || 'install agent');
    assert.match(fs.readFileSync(main, 'utf8'), /codeIntusAgent/);
    const projectId = (await json('project-id')).projectId;
    const events = await connect('/debug?projectId=' + projectId);
    agent = fork(path.join(root, 'server-demo.cjs'), [env.PORT, projectId, demoUrl],
      { cwd: root, env: { ...env, NODE_ENV: 'development' }, silent: true });
    agent.stderr.pipe(process.stderr);
    await until(() => events.some(s => s.includes('demo-log')) && events.some(s => s.includes('/demo-request')), 'server inspector events');
    console.log('Watcher, agent, console and network passed');
    if (process.argv.includes('--browser')) {
      browser = await require('playwright').chromium.launch({ channel: 'chrome' });
      const dashboard = await browser.newPage();
      await dashboard.goto(base);
      await dashboard.waitForSelector('#root > *');
      const js = require('esbuild').buildSync({ entryPoints: [main], bundle: true, write: false }).outputFiles[0].text;
      demo.removeAllListeners('request');
      demo.on('request', (req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><html lang="en"><title>Demo SEO Title</title><body><h1>Demo</h1></body></html>');
      });
      const page = await browser.newPage();
      await page.goto(demoUrl);
      await page.addScriptTag({ content: js });
      await page.evaluate(() => { console.log('browser-log'); return fetch('/browser-request').then(r => r.text()); });
      await until(() => ['browser-log', '/browser-request', 'Demo SEO Title'].every(v => events.some(s => s.includes(v))), 'web inspectors');
      console.log('Chrome dashboard and browser console/network/SEO passed');
    }
    assert.ok((await json('agent/uninstall', 'DELETE')).success);
    assert.equal(fs.readFileSync(main, 'utf8').trim(), before.trim());
  } finally {
    if (browser) await browser.close();
    if (agent) { const stopped = once(agent, 'close'); agent.kill(); await stopped; }
    for (const socket of sockets) socket.close();
    demo.close();
    demo.closeAllConnections();
    if (cli.connected) cli.send('shutdown');
    const timeout = setTimeout(() => cli.kill(), 10000);
    const [code] = await exited;
    clearTimeout(timeout);
    assert.equal(code, 0, 'clean CLI exit');
  }
  await assert.rejects(fetch(base, { signal: AbortSignal.timeout(2000) }));
  manage(false);
  assert.ok(!fs.existsSync(pkg) && !fs.existsSync(shim) && !fs.existsSync(shim + '.cmd'));
  console.log('Shutdown and package removal passed');
}

fs.writeFileSync(path.join(root, 'server-demo.cjs'), [
  'const [port,id,url] = process.argv.slice(2);',
  'require("./node_modules/codeintus/codeIntusAgent-dist/server.cjs").startServerInspector(port,id);',
  'setInterval(() => { console.log("demo-log"); fetch(url+"/demo-request").then(r=>r.text()); }, 500);',
].join('\n'));
smoke().catch(e => { console.error(e); process.exitCode = 1; }).finally(() =>
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

