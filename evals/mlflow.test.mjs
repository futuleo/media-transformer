import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import models from "./config/models.json" with { type: "json" };
import policy from "./config/thresholds.json" with { type: "json" };
import { exportGateToMlflow, localTrackingPort, logGateRun } from "./mlflow.mjs";

const runId = "a".repeat(32);
const secret = "synthetic-do-not-export-marker";
const exec = promisify(execFile);
const evalDir = fileURLToPath(new URL(".", import.meta.url));
const reportPath = "evals/results/promptfoo-ci.json";
const result = {
  models,
  rates: Object.fromEntries(
    Object.entries(policy.metrics).map(([key, threshold]) => [
      key,
      threshold.minimum ?? threshold.maximum,
    ]),
  ),
  passed: true,
  commit: "b".repeat(40),
};

async function fakeMlflow(t, reply = () => ({})) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const operation = req.url.split("/").at(-1);
    calls.push({ method: req.method, path: req.url, headers: req.headers, body });
    const {
      status = 200,
      headers,
      response = operation === "create" ? { run: { info: { run_id: runId } } } : {},
    } = reply(operation);
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(response));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { uri: `http://127.0.0.1:${server.address().port}`, calls };
}

function isolatedGate(t) {
  const data = fileURLToPath(new URL("../data/", import.meta.url));
  mkdirSync(data, { recursive: true });
  const cwd = mkdtempSync(join(data, "mlflow-gate-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync(new URL("../package.json", import.meta.url), join(cwd, "package.json"));
  cpSync(evalDir, join(cwd, "evals"), {
    recursive: true,
    filter: (source) => source !== join(evalDir, "results"),
  });
  return cwd;
}

async function runScript(script, cwd, tracker) {
  try {
    const output = await exec("npm", ["run", script], {
      cwd,
      env: { ...process.env, MLFLOW_TRACKING_URI: tracker.uri },
      timeout: 30_000,
    });
    return { ...output, code: 0 };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return error;
  }
}

function regressChecklistOutput(cwd) {
  const provider = join(cwd, "evals/providers/deterministic.mjs");
  const output = JSON.stringify({ sections: [{ content: secret }] });
  writeFileSync(
    provider,
    readFileSync(provider, "utf8").replace(
      "    const entries = parseCatalog(catalog, duration);",
      `    if (title === "Checklist") return { output: ${JSON.stringify(output)} };
    const entries = parseCatalog(catalog, duration);`,
    ),
  );
}

test("only a canonical HTTP IPv4 loopback URI with an explicit valid port is accepted", () => {
  assert.equal(localTrackingPort(), 5000);
  assert.equal(localTrackingPort("http://127.0.0.1:65535"), 65535);
  for (const uri of [
    "",
    "https://127.0.0.1:5000",
    "http://localhost:5000",
    "http://127.1:5000",
    "http://127.0.0.1",
    "http://127.0.0.1:0",
    "http://127.0.0.1:05000",
    "http://127.0.0.1:65536",
    "http://127.0.0.1:5000/",
    "http://127.0.0.1:5000?q=secret",
    "http://127.0.0.1:5000#secret",
    "http://127.0.0.1:5000\n",
    `http://user:${secret}@127.0.0.1:5000`,
    "http://127.0.0.1.example.invalid:5000",
    "http://0.0.0.0:5000",
    "http://example.invalid:5000",
    "file:///data/mlflow",
  ]) {
    assert.throws(() => localTrackingPort(uri), /MLFLOW_TRACKING_URI must be/);
  }
});

test("exports only checked-in identities and numeric gate aggregates, with no auth or artifacts", async (t) => {
  const tracker = await fakeMlflow(t, (operation) =>
    operation === "create"
      ? {
          response: { run: { info: { run_id: runId, artifact_uri: `https://${secret}.invalid` } } },
        }
      : {},
  );
  const input = structuredClone(result);
  input.models.prompt.path = `/private/${secret}`;
  input.models.dataset.transcript = secret;
  input.models.providers[0].endpoint = `https://${secret}.invalid`;
  input.models.providers[0].apiKey = secret;
  input.rows = [{ renderedPrompt: secret, privateMedia: secret }];
  input.tags = [{ key: "token", value: secret }];

  await logGateRun(input, tracker.uri);
  assert.deepEqual(
    tracker.calls.map(({ method, path }) => [method, path]),
    ["create", "log-batch", "update"].map((operation) => [
      "POST",
      `/api/2.0/mlflow/runs/${operation}`,
    ]),
  );
  assert.ok(!JSON.stringify(tracker.calls).includes(secret));
  assert.ok(tracker.calls.every(({ headers }) => headers.authorization === undefined));
  const [create, log, update] = tracker.calls.map(({ body }) => body);
  assert.ok(Number.isSafeInteger(create.start_time));
  assert.deepEqual(create, {
    experiment_id: "0",
    run_name: "media-transformer-offline-gate",
    start_time: create.start_time,
  });
  assert.deepEqual(log, {
    run_id: runId,
    params: [
      { key: "prompt_id", value: "grounded-output-v2" },
      { key: "prompt_version", value: "2.0.0" },
      { key: "dataset_id", value: "media-transformer-evals" },
      { key: "dataset_version", value: "3.0.0" },
      { key: "provider_id", value: "deterministic-evidence" },
      { key: "model_id", value: "extractive-stub-v1" },
      { key: "git_commit", value: result.commit },
    ],
    metrics: [...Object.entries(result.rates), ["gate_passed", 1]].map(([key, value]) => ({
      key,
      value,
      timestamp: create.start_time,
      step: 0,
    })),
  });
  assert.ok(update.end_time >= create.start_time);
  assert.deepEqual(update, { run_id: runId, status: "FINISHED", end_time: update.end_time });
});

test("fails before any request on unexpected identities, metric keys, or invalid values", async (t) => {
  const tracker = await fakeMlflow(t);
  for (const change of [
    (input) => (input.models.prompt.id = secret),
    (input) => (input.models.prompt.version = `2.0.0-${secret}`),
    (input) => (input.models.prompt.version = "2.1.0"),
    (input) => (input.models.dataset.id = secret),
    (input) => (input.models.dataset.version = "3.0.0\n"),
    (input) => (input.models.providers[0].externalTraffic = true),
    (input) => (input.models.providers[0].model = secret),
    (input) => input.models.providers.push(input.models.providers[0]),
    (input) => (input.commit = `${input.commit}\n`),
    (input) => (input.rates[secret] = 1),
    (input) => delete input.rates.validJsonRate,
    (input) => (input.rates.validJsonRate = "1"),
    (input) => (input.rates.validJsonRate = Infinity),
    (input) => (input.rates.validJsonRate = 1.01),
    (input) => (input.passed = secret),
  ]) {
    const bad = structuredClone(result);
    change(bad);
    await assert.rejects(logGateRun(bad, tracker.uri), /(?:Unsupported|Invalid).*MLflow export/);
  }
  await assert.rejects(logGateRun(result, `${tracker.uri}/`), /MLFLOW_TRACKING_URI must be/);
  assert.deepEqual(tracker.calls, []);
});

test("the gate exporter ignores Git overrides, MLflow credentials, and external provider settings", async (t) => {
  const tracker = await fakeMlflow(t);
  for (const [name, value] of Object.entries({
    MLFLOW_TRACKING_URI: tracker.uri,
    MLFLOW_TRACKING_TOKEN: secret,
    MLFLOW_TRACKING_USERNAME: secret,
    MLFLOW_TRACKING_PASSWORD: secret,
    MEDIA_TRANSFORMER_EVAL_MODEL: secret,
    MEDIA_TRANSFORMER_EVAL_API_BASE: `https://${secret}.invalid`,
    MEDIA_TRANSFORMER_EVAL_API_KEY: secret,
    GIT_DIR: `/invalid/${secret}`,
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  await exportGateToMlflow(models, result.rates, true);
  assert.equal(tracker.calls.length, 3);
  assert.ok(!JSON.stringify(tracker.calls).includes(secret));
});

test("records a validated regression as FAILED without logging details of violations", async (t) => {
  const tracker = await fakeMlflow(t);
  await logGateRun(
    {
      ...result,
      passed: false,
      rates: { ...result.rates, validJsonRate: 0.5 },
      violations: [secret],
    },
    tracker.uri,
  );
  assert.equal(tracker.calls[1].body.metrics.find(({ key }) => key === "validJsonRate").value, 0.5);
  assert.equal(tracker.calls[1].body.metrics.find(({ key }) => key === "gate_passed").value, 0);
  assert.equal(tracker.calls[2].body.status, "FAILED");
  assert.ok(!JSON.stringify(tracker.calls).includes(secret));
});

test("does not follow a redirect or send any later requests", async (t) => {
  const target = await fakeMlflow(t);
  const tracker = await fakeMlflow(t, (operation) =>
    operation === "log-batch"
      ? { status: 307, headers: { location: `${target.uri}/receipt` } }
      : {},
  );
  await assert.rejects(logGateRun(result, tracker.uri), /log-batch returned HTTP 307/);
  assert.equal(tracker.calls.length, 2);
  assert.deepEqual(target.calls, []);
});

test("rejects a noncanonical run ID before transmitting the batch", async (t) => {
  const tracker = await fakeMlflow(t, () => ({
    response: { run: { info: { run_id: `${runId}\n` } } },
  }));
  await assert.rejects(logGateRun(result, tracker.uri), /Invalid MLflow run ID/);
  assert.equal(tracker.calls.length, 1);
});

test("npm scripts preserve Promptfoo's assertion failure exit and only eval:mlflow tracks it", async (t) => {
  const tracker = await fakeMlflow(t);
  const cwd = isolatedGate(t);
  regressChecklistOutput(cwd);

  const tracked = await runScript("eval:mlflow", cwd, tracker);
  assert.equal(tracked.code, 100, tracked.stderr);
  const latestReport = join(cwd, reportPath);
  const { stats, results: rows } = JSON.parse(readFileSync(latestReport, "utf8")).results;
  assert.equal(stats.errors, 0);
  assert.equal(stats.failures, 1);
  const { componentResults } = rows.find(({ success }) => !success).gradingResult;
  const passedByType = new Map(
    componentResults.map(({ assertion, pass }) => [assertion.type, pass]),
  );
  assert.equal(passedByType.get("is-json"), true);
  assert.equal(passedByType.get("javascript"), false);
  assert.equal(tracker.calls.length, 3);
  const [, batch, update] = tracker.calls;
  const metrics = Object.fromEntries(batch.body.metrics.map(({ key, value }) => [key, value]));
  assert.equal(metrics.promptfooPassRate, (rows.length - 1) / rows.length);
  assert.equal(metrics.validJsonRate, 1);
  assert.equal(metrics.gate_passed, 0);
  assert.equal(update.body.status, "FAILED");
  assert.ok(!JSON.stringify(tracker.calls).includes(secret));

  const plain = await runScript("eval:gate", cwd, tracker);
  assert.equal(plain.code, 100, plain.stderr);
  assert.equal(tracker.calls.length, 3);

  // Leave a complete assertion-failure report at the public path, then simulate
  // a fresh invocation that exits 100 without writing a usable report.
  const previous = readFileSync(latestReport, "utf8");
  const bin = join(cwd, "node_modules/.bin");
  mkdirSync(bin, { recursive: true });
  const stub = join(bin, "promptfoo");
  writeFileSync(stub, "#!/bin/sh\nexit 100\n", { mode: 0o700 });
  const missing = await runScript("eval:mlflow", cwd, tracker);
  assert.notEqual(missing.code, 0);
  assert.match(missing.stderr, /did not write a fresh, readable JSON report/);
  assert.equal(tracker.calls.length, 3);

  writeFileSync(
    stub,
    '#!/usr/bin/env node\nimport("node:fs").then(({ writeFileSync }) => {\n' +
      '  writeFileSync(process.argv.at(-1), "{");\n  process.exitCode = 100;\n});\n',
  );
  const malformed = await runScript("eval:mlflow", cwd, tracker);
  assert.notEqual(malformed.code, 0);
  assert.match(malformed.stderr, /did not write a fresh, readable JSON report/);
  assert.equal(tracker.calls.length, 3);
  assert.equal(readFileSync(latestReport, "utf8"), previous);
});

test("npm run eval:mlflow does not track completed reports with provider errors", async (t) => {
  const tracker = await fakeMlflow(t);
  const cwd = isolatedGate(t);
  writeFileSync(
    join(cwd, "evals/providers/deterministic.mjs"),
    `export default class {
      id() { return "deterministic-evidence"; }
      async callApi() { return { error: "Synthetic provider error" }; }
    }\n`,
  );
  const errored = await runScript("eval:mlflow", cwd, tracker);
  assert.notEqual(errored.code, 0);
  assert.match(errored.stderr, /report has infrastructure errors/);
  assert.deepEqual(tracker.calls, []);
});

test("npm run eval:mlflow does not publish or track a thrown JavaScript grader", async (t) => {
  const tracker = await fakeMlflow(t);
  const cwd = isolatedGate(t);
  // The honest grader would also fail this output. Pass and score alone cannot
  // distinguish that quality failure from Promptfoo's catch result.
  regressChecklistOutput(cwd);
  const assertions = join(cwd, "evals/assertions.mjs");
  writeFileSync(
    assertions,
    readFileSync(assertions, "utf8").replace(
      "export default function assertGroundedOutput(output, context) {",
      `export default function assertGroundedOutput(output, context) {
  if (context.vars.fixtureId === "checklist-long-exact") throw new Error("Synthetic grader error");`,
    ),
  );

  const errored = await runScript("eval:mlflow", cwd, tracker);
  assert.notEqual(errored.code, 0);
  assert.equal(existsSync(join(cwd, reportPath)), false, "must not publish a grader error");
  assert.deepEqual(tracker.calls, []);
  assert.match(errored.stderr, /invalid JavaScript grounding assertion result/);
});
