import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import models from "./config/models.json" with { type: "json" };
import policy from "./config/thresholds.json" with { type: "json" };
import { exportGateToMlflow, localTrackingPort, logGateRun } from "./mlflow.mjs";

const runId = "a".repeat(32);
const secret = "synthetic-do-not-export-marker";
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
