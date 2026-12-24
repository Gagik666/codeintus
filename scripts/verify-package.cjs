'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const manifest = require('../package.json');
const lock = require('../package-lock.json');
const { targets, hostTarget, load } = require('../native/loader.cjs');
const all = process.argv.includes('--all');
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run via npm run verify:package');
assert.equal(manifest.name, 'codeintus');
assert.match(manifest.version, /^\d+\.\d+\.\d+-beta\.\d+$/);
assert.equal(manifest.publishConfig.tag, 'beta');
assert.equal(lock.version, manifest.version);
assert.equal(lock.packages[''].version, manifest.version);
assert.deepEqual(lock.packages[''].engines, manifest.engines);
for (const hook of ['install', 'preinstall', 'postinstall']) assert.ok(!manifest.scripts[hook]);

const [pkg] = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--dry-run', '--json', '--ignore-scripts'],
  { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
const paths = new Set(pkg.files.map(f => f.path));
const required = ['package.json', 'README.md', 'bin/cli.js', 'native/loader.cjs',
  'server/dist/index.js', 'server/dist/native/codeIntusCore.js', 'server/dist/socialServer.js',
  'server/dist/skills/skillCli.js', 'client/dist/index.html', 'client/public/assets/codeintus.webp',
  'codeIntusAgent-dist/index.js', 'codeIntusAgent-dist/shared.js', 'codeIntusAgent-dist/server.cjs',
  'codeIntusAgent-dist/interceptors/seoInspector.js'];
const addons = Object.keys(targets).map(key => 'native/prebuilds/' + key + '/codeintus_core.node');
for (const file of [...required, ...(all ? addons : ['native/prebuilds/' + hostTarget() + '/codeintus_core.node'])]) {
  assert.ok(paths.has(file), 'Missing ' + file);
}
for (const file of paths) {
  assert.ok(required.includes(file) || addons.includes(file) ||
    /^(?:client\/dist\/.+|(?:server\/dist|codeIntusAgent-dist)\/.+\.js)$/.test(file), 'Unexpected ' + file);
  assert.doesNotMatch(file, /(?:^|\/)(?:offline|reports?|benchmarks?|tests?|node_modules|\.env)(?:\/|$)|\.(?:mp4|tgz|map)$/i);
}
assert.ok(pkg.files.some(f => f.path.startsWith('client/dist/') && f.path.endsWith('.js')));
load();
console.log(pkg.filename, pkg.entryCount, 'files, bytes packed/unpacked:', pkg.size, pkg.unpackedSize);
for (const f of pkg.files.filter(f => f.path.endsWith('.node'))) {
  assert.ok(addons.includes(f.path) && f.size > 0, 'Unexpected addon: ' + f.path);
  console.log(f.path, f.size);
}
