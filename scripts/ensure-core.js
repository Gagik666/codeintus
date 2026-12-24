#!/usr/bin/env node
'use strict';

const { buildCore } = require('./build-core');
const { load } = require('../native/loader.cjs');

function ensureCore() {
  try {
    buildCore();
  } catch (err) {
    if (err.code !== 'ENOENT' || err.path !== 'cargo') throw err;
    load();
    console.warn('[codeintus] Cargo unavailable. Using the existing native build without recompiling.');
  }
}

if (require.main === module) ensureCore();
module.exports = { ensureCore };
