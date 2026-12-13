import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkGate } from "./gate.mjs";

const root = new URL("../", import.meta.url);
const resultsDir = fileURLToPath(new URL("./results/", import.meta.url));
const reportName = "promptfoo-ci.json";
const assertionFailureExit = 100;
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function readCompletedRows(reportPath, status) {
  let report;
  try {
    report = readJson(reportPath);
  } catch {
    throw new Error("Promptfoo did not write a fresh, readable JSON report.");
  }
  const { results: rows, stats } = report?.results ?? {};
  assert(Array.isArray(rows), "Promptfoo report is missing result rows.");
  assert(
    stats?.errors === 0,
    "Promptfoo report has infrastructure errors or missing error counts.",
  );
  let failures = 0;
  for (const row of rows) {
    // The pinned Promptfoo CLI's JSON uses failureReason 0 for a pass, 1 for an
    // assertion failure, and 2 for an evaluation error. Only the first two may be graded.
    assert(
      typeof row?.success === "boolean" &&
        row.failureReason === (row.success ? 0 : 1) &&
        row.gradingResult?.pass === row.success &&
        Object.hasOwn(row.response ?? {}, "output") &&
        !row.response.error,
      "Promptfoo report has an invalid or errored result row.",
    );
    if (!row.success) failures++;
  }
  assert(
    stats.failures === failures && stats.successes === rows.length - failures,
    "Promptfoo report totals do not match its result rows.",
  );
  assert(
    status === (failures > 0 ? assertionFailureExit : 0),
    "Promptfoo exit status does not match its assertion results.",
  );
  return rows;
}

async function runGate() {
  const args = process.argv.slice(2);
  const trackLocally = args.length === 1 && args[0] === "--mlflow";
  assert(args.length === 0 || trackLocally, "Usage: node evals/run-gate.mjs [--mlflow]");
  const dataset = readJson(new URL("./fixtures/dataset-v3.json", import.meta.url));
  const models = readJson(new URL("./config/models.json", import.meta.url));
  const policy = readJson(new URL("./config/thresholds.json", import.meta.url));
  assert.equal(models.dataset.version, dataset.version);
  assert.equal(models.dataset.path, "evals/fixtures/dataset-v3.json");
  assert.equal(models.prompt.path, "evals/prompts/grounded-output-v2.txt");

  mkdirSync(resultsDir, { recursive: true });
  const runDir = mkdtempSync(join(resultsDir, ".gate-"));
  try {
    const reportPath = join(runDir, reportName);
    const { status, error, signal } = spawnSync(
      "promptfoo",
      [
        "eval",
        "-c",
        "evals/promptfoo.ci.yaml",
        "--no-cache",
        "--no-share",
        "--no-progress-bar",
        "--no-table",
        "--no-write",
        "-o",
        reportPath,
      ],
      {
        cwd: root,
        stdio: "inherit",
        env: {
          ...process.env,
          PROMPTFOO_CONFIG_DIR: runDir,
          PROMPTFOO_DISABLE_TELEMETRY: "1",
          PROMPTFOO_DISABLE_UPDATE: "1",
          PROMPTFOO_FAILED_TEST_EXIT_CODE: String(assertionFailureExit),
          PROMPTFOO_PASS_RATE_THRESHOLD: "100",
        },
      },
    );
    if (error || signal || (status !== 0 && status !== assertionFailureExit)) {
      console.error(`Promptfoo execution failed: ${error?.message ?? signal ?? status}.`);
      return status || 1;
    }

    // A previous or concurrent invocation can never supply this run's input.
    const rows = readCompletedRows(reportPath, status);
    const { rates, violations } = checkGate(dataset, policy, rows);
    renameSync(reportPath, join(resultsDir, reportName));

    console.log(`Validated Promptfoo report: evals/results/${reportName}`);
    console.log("Promptfoo metrics:", JSON.stringify(rates));
    const passed = status === 0 && violations.length === 0;
    if (passed) {
      console.log(
        `Eval quality gate passed: ${dataset.fixtures.length} fixtures; policy v${policy.version}.`,
      );
    } else {
      console.error(
        `Eval quality gate failed:\n${violations.join("\n") || "Promptfoo assertions failed."}`,
      );
    }
    const gateExit = status || (passed ? 0 : 1);
    if (trackLocally) {
      const { exportGateToMlflow } = await import("./mlflow.mjs");
      try {
        await exportGateToMlflow(models, rates, passed);
        console.log("Recorded aggregate gate results in local MLflow.");
      } catch (error) {
        console.error(`Local MLflow export failed: ${error.message}`);
        return gateExit || 1;
      }
    }
    return gateExit;
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await runGate();
} catch (error) {
  console.error(`Could not complete evaluation gate: ${error.message}`);
  process.exitCode = 1;
}
