const assert = require("assert");
const nodePath = require("../../loader.cjs").binaryPath();

try {
  const core = require(nodePath);
  console.log("Loading native module from:", nodePath);

  assert.strictEqual(typeof core.getCoreInfo, "function", "getCoreInfo should be a function");

  const info = core.getCoreInfo();
  console.log("getCoreInfo() result:", info);

  assert.strictEqual(info.name, "codeintus-core", "name should match package name");
  assert.strictEqual(info.runtime, "node", "runtime should be node");
  assert.strictEqual(info.engine, "rust", "engine should be rust");
  assert.ok(info.version && info.version.length > 0, "version should be non-empty");

  const scan = core.scanProjectSync(__dirname, { maxDepth: 1 });
  assert.ok(scan.tree.some(entry => entry.name === "test_binding.js"), "native scan missed the binding test");
  console.log("Native binding and filesystem scan passed");
} catch (err) {
  console.error("Native module test failed:", err);
  process.exit(1);
}
