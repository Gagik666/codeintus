'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rustTarget } = require('./build-core.js');
const { targets, linuxLibc, selectTarget, hostTarget, load } = require('../native/loader.cjs');

for (const arch of ['x64', 'arm64']) {
  for (const platform of ['darwin', 'win32']) {
    assert.equal(selectTarget(platform, arch), platform + '-' + arch);
  }
  for (const libc of ['gnu', 'musl']) {
    assert.equal(selectTarget('linux', arch, libc), 'linux-' + arch + '-' + libc);
  }
}
assert.equal(Object.keys(targets).length, 8);
for (const [key, triple] of Object.entries(targets)) {
  assert.equal(rustTarget(key, 'host: ' + triple), triple);
}
for (const [key, cpu] of [['linux-x64-musl', 'x86_64'], ['linux-arm64-musl', 'aarch64']]) {
  const alpine = cpu + '-alpine-linux-musl';
  assert.equal(rustTarget(key, 'rustc 1.90.0\nhost: ' + alpine + '\nrelease: 1.90.0\n'), alpine);
  assert.throws(() => rustTarget(key, 'host: ' + cpu + '-unknown-linux-gnu'), /native musl/);
  assert.throws(() => rustTarget(key, 'missing host'), /no host/);
}
assert.throws(() => rustTarget('linux-arm64-musl', 'host: x86_64-alpine-linux-musl'), /native musl/);
assert.equal(linuxLibc({ header: { glibcVersionRuntime: '2.35' } }), 'gnu');
assert.equal(linuxLibc(null, '/lib64/ld-linux-x86-64.so.2'), 'gnu');
assert.equal(linuxLibc(null, '/lib/ld-musl-aarch64.so.1'), 'musl');
assert.equal(linuxLibc({ sharedObjects: ['/lib/libc.musl-x86_64.so.1'] }), 'musl');
assert.equal(linuxLibc({}), undefined);
for (const args of [['linux', 'x64'], ['win32', 'ia32'], ['freebsd', 'arm64'], ['linux', 'arm64', 'other']]) {
  assert.throws(() => selectTarget(...args), /Unsupported CodeIntus/);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'missing-core-'));
try {
  const copy = path.join(tmp, 'loader.cjs');
  fs.copyFileSync(require.resolve('../native/loader.cjs'), copy);
  fs.writeFileSync(path.join(tmp, 'codeintus_core.node'), 'not a native library');
  assert.throws(() => require(copy).load(), /Prebuilt addon missing.*Reinstall/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (process.argv[2]) assert.equal(hostTarget(), process.argv[2]);
assert.equal(load().getCoreInfo().engine, 'rust');
console.log('Loader tests passed for', hostTarget());
