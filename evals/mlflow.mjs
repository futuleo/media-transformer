import { execFileSync } from "node:child_process";
import { request } from "node:http";

export const loopbackHost = "127.0.0.1";
const defaultTrackingUri = `http://${loopbackHost}:5000`;
const repoRoot = new URL("../", import.meta.url);
const runName = "media-transformer-offline-gate";
// Identity or metric changes require an explicit review of what tracking may receive.
const offlineIdentity = {
  prompt_id: "grounded-output-v2",
  prompt_version: "2.0.0",
  dataset_id: "media-transformer-evals",
  dataset_version: "3.0.0",
  provider_id: "deterministic-evidence",
  model_id: "extractive-stub-v1",
};
const rateKeys = [
  "promptfooPassRate",
  "exactMatchRate",
  "semanticMatchRate",
  "structuredMatchRate",
  "formatMatchRate",
  "validJsonRate",
  "evidenceCoverageRate",
  "unsupportedClaimRateMaximum",
  "invalidCitationRateMaximum",
  "invalidTimestampRateMaximum",
  "sectionCompletenessRate",
];

export function localTrackingPort(uri = defaultTrackingUri) {
  const port = Number(/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/u.exec(uri)?.[1]);
  if (!(port <= 65535) || uri !== `http://${loopbackHost}:${port}`) {
    throw new Error(
      "MLFLOW_TRACKING_URI must be http://127.0.0.1:<port> (no path or credentials).",
    );
  }
  return port;
}

const isLowerHex = (value, ...lengths) =>
  typeof value === "string" && lengths.includes(value.length) && !/[^0-9a-f]/u.test(value);

function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "HEAD^{commit}"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { PATH: process.env.PATH },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new Error("Could not resolve the evaluation worktree Git commit.");
  }
}

function buildBatch({ models, rates, passed, commit }, timestamp) {
  const providers = Array.isArray(models?.providers)
    ? models.providers.filter((provider) => provider?.id === offlineIdentity.provider_id)
    : [];
  if (
    models?.prompt?.id !== offlineIdentity.prompt_id ||
    models.prompt.version !== offlineIdentity.prompt_version ||
    models.dataset?.id !== offlineIdentity.dataset_id ||
    models.dataset.version !== offlineIdentity.dataset_version ||
    providers.length !== 1 ||
    providers[0].model !== offlineIdentity.model_id ||
    providers[0].kind !== "offline" ||
    providers[0].externalTraffic !== false
  ) {
    throw new Error("Unsupported offline evaluation identity for MLflow export.");
  }
  if (!isLowerHex(commit, 40, 64)) {
    throw new Error("Invalid Git commit for MLflow export.");
  }
  if (
    typeof passed !== "boolean" ||
    Object.keys(rates ?? {}).length !== rateKeys.length ||
    !rateKeys.every(
      (key) =>
        Object.hasOwn(rates, key) &&
        Number.isFinite(rates[key]) &&
        rates[key] >= 0 &&
        rates[key] <= 1,
    )
  ) {
    throw new Error("Unsupported aggregate gate result for MLflow export.");
  }
  const params = { ...offlineIdentity, git_commit: commit };
  return {
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    metrics: [...rateKeys.map((key) => [key, rates[key]]), ["gate_passed", Number(passed)]].map(
      ([key, value]) => ({ key, value, timestamp, step: 0 }),
    ),
  };
}

function post(port, operation, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    // Use a direct socket to the literal loopback address, not the environment's proxy or a
    // redirect-aware client. Ignore response headers (including Location) and error bodies.
    const req = request(
      {
        hostname: loopbackHost,
        port,
        path: `/api/2.0/mlflow/runs/${operation}`,
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(5000),
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      async (response) => {
        if (response.statusCode !== 200) {
          response.destroy();
          reject(new Error(`MLflow ${operation} returned HTTP ${response.statusCode}.`));
          return;
        }
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of response) {
            size += chunk.length;
            if (size > 65536) throw new Error();
            chunks.push(chunk);
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new Error(`Invalid MLflow ${operation} response.`));
        }
      },
    );
    req.on("error", () =>
      reject(
        new Error(`Could not reach local MLflow for ${operation}; is npm run dev:mlflow running?`),
      ),
    );
    req.end(body);
  });
}

export async function logGateRun(result, trackingUri) {
  const port = localTrackingPort(trackingUri);
  const timestamp = Date.now();
  const batch = buildBatch(result, timestamp);
  const created = await post(port, "create", {
    experiment_id: "0", // MLflow's built-in Default experiment.
    run_name: runName,
    start_time: timestamp,
  });
  const runId = created?.run?.info?.run_id;
  if (!isLowerHex(runId, 32)) {
    throw new Error("Invalid MLflow run ID.");
  }
  await post(port, "log-batch", { run_id: runId, ...batch });
  await post(port, "update", {
    run_id: runId,
    status: result.passed ? "FINISHED" : "FAILED",
    end_time: Date.now(),
  });
}

export function exportGateToMlflow(models, rates, passed) {
  return logGateRun(
    { models, rates, passed, commit: gitCommit() },
    process.env.MLFLOW_TRACKING_URI,
  );
}
