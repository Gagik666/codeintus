/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const express = require("express");


const {
  ProjectLifecycleController,
  KNOWLEDGE_INDEX_STAGE_ID,
} = require("../server/dist/utils/indexer");
const {
  createSkillsHttpRouter,
  initializeLocalApiSecurity,
  installSkillForClients,
  uninstallSkillForClients,
  LOCAL_API_PREFIX,
} = require("../server/dist/skills");
const { scoreSingleTrial, evaluateRunDataset } = require("./fixtures/phase81/score-evaluation");

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

async function waitForIndexed(lifecycle, projectRoot, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const st = lifecycle.pipelineManager.getProjectPipelineStatus(projectRoot);
      if (st.stages[KNOWLEDGE_INDEX_STAGE_ID]?.status === "completed") return st;
    } catch {
      // initializing
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error("Timed out indexing Phase 8.1 benchmark workspace");
}

async function verifyGroundTruthViaInstalledSkill() {
  const fixture = path.resolve(__dirname, "./fixtures/phase81/benchmark-workspace");
  const groundTruth = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "./fixtures/phase81/tasks-and-ground-truth.json"), "utf8")
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeintus-p81-skill-"));
  const workspaceRoot = path.join(tmp, "storefront");
  fs.cpSync(fixture, workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, ".env"), "DEMO_ONLY=synthetic\n");
  const dataDir = path.join(tmp, "appdata");
  const runtimeDir = path.join(tmp, "runtime");

  const lifecycle = new ProjectLifecycleController();
  const managed = await lifecycle.openProject(workspaceRoot, undefined, { dataDir });
  await managed.startupPromise;
  const pipelineStatus = await waitForIndexed(lifecycle, workspaceRoot);

  const app = express();
  const httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = httpServer.address().port;

  const securityConfig = initializeLocalApiSecurity({
    port,
    writeRuntimeFile: true,
    runtimeDir,
    projectIds: [pipelineStatus.projectId],
  });
  const skillsHandle = createSkillsHttpRouter({ lifecycle, securityConfig });
  app.use(LOCAL_API_PREFIX, skillsHandle.router);

  const installDir = installSkillForClients({
    projectRoot: workspaceRoot,
    client: "cursor",
    projectId: pipelineStatus.projectId,
    force: true,
  })[0].targetDir;
  const projectId = pipelineStatus.projectId;
  const base = `http://127.0.0.1:${port}${LOCAL_API_PREFIX}`;
  const query = async (route, body) => {
    const response = await fetch(base + route, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + securityConfig.token, "Content-Type": "application/json" },
      body: body ? JSON.stringify({ projectId, ...body }) : undefined,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`${route} returned ${response.status}`);
    return response.json();
  };
  const inspect = relativePath => query("/files/context", { relativePath, maxTokens: 1200 });
  try {
    const skill = fs.readFileSync(path.join(installDir, "SKILL.md"), "utf8");
    assert.ok(skill.includes(projectId) && !skill.includes(securityConfig.token));
    const status = await query("/status?projectId=" + projectId);
    assert.equal(status.project.ready, true);
    assert.ok(status.storage.fileCount >= 18);

    for (const task of groundTruth.tasks) {
      for (const rel of task.expectedFiles) {
        const result = await inspect(rel);
        assert.equal(result.file.relativePath, rel, `Expected indexed file '${rel}' for ${task.id}`);
      }
      for (const sym of task.expectedSymbols) {
        const result = await query("/symbols/find", { query: sym, exact: true });
        assert.ok(result.totalMatched >= 1, `Expected indexed symbol '${sym}' for ${task.id}`);
      }
      for (const edge of task.expectedDependencies || []) {
        const { file } = await inspect(edge.from);
        const deps = await query(`/files/${file.fileId}/dependencies?projectId=${projectId}`);
        assert.equal(deps.file.relativePath, edge.from);
        const foundEdge = deps.dependencies.some(d => d.targetRelativePath === edge.to);
        assert.ok(foundEdge, `Expected dependency edge '${edge.from}' -> '${edge.to}' for ${task.id}`);
      }
    }

    await assert.rejects(() => inspect(".env"), /returned 40[034]/);
    console.log("[PASS] Ground-truth index parity via the installed Skill HTTP API");
  } finally {
    uninstallSkillForClients({ projectRoot: workspaceRoot, client: "cursor" });
    await skillsHandle.close();
    await managed.close().catch(() => {});
    await lifecycle.shutdown().catch(() => {});
    await new Promise((resolve) => httpServer.close(resolve));
    rmSafe(tmp);
  }
}

function verifyScorerLogic() {
  const groundTruthSpec = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "./fixtures/phase81/tasks-and-ground-truth.json"), "utf8")
  );
  const modelsCatalog = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "./fixtures/phase81/models.catalog.json"), "utf8")
  );

  const unitTrials = [
    {
      trialId: "u-base-1",
      provider: "OpenAI",
      modelId: "gpt-6-astra",
      condition: "baseline",
      taskId: "task2_auth_discovery",
      repeatIndex: 1,
      citedFiles: groundTruthSpec.tasks[1].expectedFiles,
      citedSymbols: groundTruthSpec.tasks[1].expectedSymbols,
      citedDependencies: groundTruthSpec.tasks[1].expectedDependencies,
      citedLineRanges: groundTruthSpec.tasks[1].expectedLineRanges,
      usage: { inputTokens: 12000, cachedInputTokens: 2000, outputTokens: 800 },
    },
    {
      trialId: "u-asst-1",
      provider: "OpenAI",
      modelId: "gpt-6-astra",
      condition: "assisted",
      taskId: "task2_auth_discovery",
      repeatIndex: 1,
      citedFiles: groundTruthSpec.tasks[1].expectedFiles,
      citedSymbols: groundTruthSpec.tasks[1].expectedSymbols,
      citedDependencies: groundTruthSpec.tasks[1].expectedDependencies,
      citedLineRanges: groundTruthSpec.tasks[1].expectedLineRanges,
      skillQueryCommands: ["status", "symbol", "context"],
      usage: { inputTokens: 3000, cachedInputTokens: 0, outputTokens: 800 },
    },
    {
      trialId: "u-missing-usage",
      provider: "Google",
      modelId: "gemini-4-carbon",
      condition: "assisted",
      taskId: "task1_project_understanding",
      repeatIndex: 1,
      citedFiles: [".env"],
      citedSymbols: [],
      citedDependencies: [],
      citedLineRanges: {},
      usage: {},
    },
  ];

  const scoredMissing = scoreSingleTrial(unitTrials[2], groundTruthSpec, modelsCatalog);
  assert.equal(scoredMissing.usage.inputTokens, null);
  assert.equal(scoredMissing.usage.estimatedCostUsd, null);
  assert.deepEqual(scoredMissing.metrics.leakedForbiddenFiles, [".env"]);

  const datasetSummary = evaluateRunDataset({
    trials: unitTrials.slice(0, 2),
    groundTruthSpec,
    modelsCatalog,
  });
  assert.equal(datasetSummary.comparisons.length, 1);
  assert.equal(datasetSummary.comparisons[0].tokenReductionPercent, 75);
  assert.equal(datasetSummary.comparisons[0].baselineCompositeMean, 1);
  assert.equal(datasetSummary.comparisons[0].assistedCompositeMean, 1);
  assert.equal(datasetSummary.comparisons[0].skillAdoptionRate, 1);
  assert.equal(datasetSummary.comparisons[0].meetsMinThreeTrials, false);
  console.log("[PASS] Phase 8.1 Skill rubric scorer & null preservation");
}

async function main() {
  console.log("=== Phase 8.1 Skill-Based Harness & Ground-Truth Verification ===");
  await verifyGroundTruthViaInstalledSkill();
  verifyScorerLogic();
  console.log("=== ALL PHASE 8.1 SKILL HARNESS VERIFICATIONS PASSED ===");
}

main().catch((err) => {
  console.error("Phase 8.1 verification failed:", err);
  process.exit(1);
});
