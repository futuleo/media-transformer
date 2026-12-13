import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { localTrackingPort, loopbackHost } from "./mlflow.mjs";

try {
  const port = localTrackingPort(process.env.MLFLOW_TRACKING_URI);
  const repoRoot = new URL("../", import.meta.url);
  const state = new URL("data/mlflow/", repoRoot);
  const artifacts = new URL("artifacts/", state);
  mkdirSync(artifacts, { recursive: true, mode: 0o700 });
  const { error, status } = spawnSync(
    "mlflow",
    [
      "server",
      "--host",
      loopbackHost,
      "--port",
      String(port),
      "--workers",
      "1",
      "--backend-store-uri",
      "sqlite:///data/mlflow/tracking.db",
      "--no-serve-artifacts",
      "--default-artifact-root",
      artifacts.href,
    ],
    {
      cwd: repoRoot,
      stdio: "inherit",
      // Don't inherit MLflow storage, auth, proxy, or server configuration from the shell.
      env: {
        PATH: process.env.PATH,
        HOME: fileURLToPath(state),
        MLFLOW_DISABLE_TELEMETRY: "true",
      },
    },
  );
  if (error?.code === "ENOENT") {
    throw new Error("MLflow CLI not found on PATH; install it separately to use local tracking.");
  }
  if (error) throw error;
  process.exitCode = status ?? 1;
} catch (error) {
  console.error(`Local MLflow server: ${error.message}`);
  process.exitCode = 1;
}
