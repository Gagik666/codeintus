'use strict';

const path = require('node:path');
const fs = require('node:fs');

// Resolve for the running Node executable, including Rosetta and Windows emulation.
// Keep the keys identical to the directories transported by CI.
const targets = Object.freeze({
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-x64-gnu': 'x86_64-unknown-linux-gnu',
  'linux-arm64-gnu': 'aarch64-unknown-linux-gnu',
  'linux-x64-musl': 'x86_64-unknown-linux-musl',
  'linux-arm64-musl': 'aarch64-unknown-linux-musl',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
});

function linuxLibc(report, maps = '') {
  if (report?.header?.glibcVersionRuntime) return 'gnu';
  const libraries = (report?.sharedObjects || []).join('\n') + '\n' + maps;
  if (/\/(?:ld-musl-|libc\.musl-)/.test(libraries)) return 'musl';
  if (/\/(?:ld-linux-|libc\.so\.6\b)/.test(libraries)) return 'gnu';
  return undefined;
}

function detectLibc() {
  // Prefer the process's mapped loader. A distro name or the presence of ldd
  // is ambiguous in mixed-libc images and minimal containers.
  try {
    const libc = linuxLibc(null, fs.readFileSync('/proc/self/maps', 'utf8'));
    if (libc) return libc;
  } catch { /* procfs may be unavailable */ }
  try { return linuxLibc(process.report?.getReport()); } catch { return undefined; }
}

function selectTarget(platform, arch, libc) {
  const key = platform + '-' + arch + (platform === 'linux' ? '-' + (libc || 'unknown') : '');
  if (!Object.hasOwn(targets, key)) {
    throw new Error('Unsupported CodeIntus Rust Core target: ' + key +
      '. Use Node.js 22.12+ on macOS, Windows or Linux (glibc or musl), x64 or arm64.' +
      (platform === 'linux' && !libc ? ' Enable /proc/self/maps or Node diagnostic reports to detect libc.' : ''));
  }
  return key;
}

function hostTarget() {
  return selectTarget(process.platform, process.arch, process.platform === 'linux' ? detectLibc() : undefined);
}

function binaryPath(key = hostTarget()) {
  if (!Object.hasOwn(targets, key)) throw new Error('Unknown native target: ' + key);
  return path.join(__dirname, 'prebuilds', key, 'codeintus_core.node');
}

function load() {
  const key = hostTarget();
  const file = binaryPath(key);
  try {
    const binding = require(file);
    const info = binding.getCoreInfo();
    if (info.name !== 'codeintus-core' || info.engine !== 'rust' ||
        typeof binding.scanProject !== 'function' || typeof binding.scanProjectSync !== 'function' ||
        typeof binding.startProjectWatcherAsync !== 'function' || typeof binding.openProjectStorage !== 'function') {
      throw new Error('Invalid CodeIntus native interface');
    }
    return binding;
  } catch (cause) {
    const reason = fs.existsSync(file) ? cause.message : 'Prebuilt addon missing from package';
    throw new Error('Cannot load CodeIntus Rust Core for ' + key + ' (Node ' + process.versions.node +
      '): ' + reason + '. Reinstall a complete CodeIntus package for this runtime. ' +
      'For a source checkout, run npm run build on this machine.', { cause });
  }
}

module.exports = { targets, linuxLibc, selectTarget, hostTarget, binaryPath, load };
