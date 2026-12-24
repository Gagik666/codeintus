#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { binaryPath, hostTarget, targets, load } = require('../native/loader.cjs');
const root = path.resolve(__dirname, '..');
const cwd = path.join(root, 'native', 'codeintus-core');

// Alpine's packaged Rust uses an "alpine" vendor in the host triple. Its
// standard library is installed for that exact triple, unlike rustup's "unknown".
function rustTarget(key, rustcVersion) {
  const standard = targets[key];
  if (!standard) throw new Error('Unknown distribution target: ' + key);
  if (!key.endsWith('-musl')) return standard;

  const version = rustcVersion ?? execFileSync(process.env.RUSTC || 'rustc', ['-vV'], {
    cwd, encoding: 'utf8',
  });
  const host = /^host:[ \t]+(\S+)/m.exec(version)?.[1];
  if (host !== standard && host !== standard.replace('-unknown-', '-alpine-')) {
    throw new Error('Expected a native musl Rust toolchain for ' + key +
      ', got ' + (host || 'no host from rustc -vV'));
  }
  return host;
}

function buildCore() {
  const key = hostTarget();
  const target = rustTarget(key);
  console.log('Building Rust Core for ' + key + ' with Cargo target ' + target);
  const output = binaryPath(key);
  const flags = [
    process.env.CARGO_ENCODED_RUSTFLAGS ?? process.env.RUSTFLAGS?.trim().split(/\s+/).join('\x1f'),
    '--remap-path-prefix=' + (process.env.CARGO_HOME || path.join(homedir(), '.cargo')) + '=cargo',
    '--remap-path-prefix=' + root + '=codeintus',
    key.endsWith('-musl') && '-Ctarget-feature=-crt-static',
  ].filter(Boolean).join('\x1f');

  // Cargo owns freshness checks, profile paths, CARGO_TARGET_DIR and filenames.
  const args = ['build', '--locked', '--release', '--target', target, '--message-format=json-render-diagnostics'];
  const log = execFileSync('cargo', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags },
  });
  const artifact = log.trim().split('\n').map(line => JSON.parse(line)).find(msg =>
    msg.reason === 'compiler-artifact' && msg.target.name === 'codeintus_core' &&
    msg.target.crate_types.includes('cdylib'));
  const library = artifact?.filenames.find(name => /\.(dll|dylib|so)$/.test(name));
  if (!library) throw new Error('Cargo produced no native library for ' + target);

  fs.mkdirSync(path.dirname(output), { recursive: true });
  // Never truncate a mapped addon. On Windows avoid replacing an identical,
  // locked binary when multiple development processes check the same build.
  if (!fs.existsSync(output) || !fs.readFileSync(output).equals(fs.readFileSync(library))) {
    const tmp = output + '.' + process.pid + '.tmp';
    try {
      fs.copyFileSync(library, tmp, fs.constants.COPYFILE_EXCL);
      fs.renameSync(tmp, output);
    } catch (error) {
      if (error.code !== 'EEXIST') fs.rmSync(tmp, { force: true });
      throw error;
    }
  }
  const info = load().getCoreInfo();
  console.log('Loaded ' + info.name + ' ' + info.version + ' for ' + key + ' (' + target + ')');
}

if (require.main === module) buildCore();
module.exports = { buildCore, rustTarget };
