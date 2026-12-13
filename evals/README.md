# Evaluation suite

From the repository root, using Node 22:

```bash
npm ci
npm test
npm run build
npm run eval:gate
npm run test:eval-mlflow
```

CI runs these complementary checks:

- `npm test` exercises the application contracts with synthetic data: rights
  gating before any YouTube request, authorized caption selection and local VTT
  transcription, UTF-8 and PDF offsets, workspace-scoped text/PDF retrieval,
  top-k RAG and hierarchical-summary provenance, and admin job/output states.
- `npm run eval:gate` runs negative controls and a shared Promptfoo dataset against
  an offline extractive stub. The stub reads only the rendered prompt; exact
  targets, semantic labels, and unsupported claims are kept on the assertion
  side. The gate also checks the actual rendered task, evidence, and grounding
  rules. This checks the eval plumbing and contracts, not live model quality.
- `npm run test:eval-mlflow` checks the exporter's allowlist and failure handling
  against a loopback HTTP fake in a separate CI step. CI does not install or
  start MLflow or run `npm run eval:mlflow`.

The gate matches one result per fixture ID in `fixtures/dataset-v3.json`,
including two distinct summary cases. `config/thresholds.json` requires sample
minimums, 100% pass/coverage rates, and zero known unsupported claims, invalid
citations, or out-of-range timestamp mentions. Semantic and contradiction checks
use fixture-labeled phrases and rebuttals, not a model judge. Seconds ranges,
clock timestamps, and explicit seconds offsets are checked against the cited
range; production tests separately validate typed timestamps and offsets.
Each invocation evaluates a fresh report with Promptfoo sharing, telemetry, and
update checks disabled. `results/promptfoo-ci.json` is replaced only after the
new report is validated, including reports with ordinary assertion failures.

`config/models.json` records the current dataset, `prompts/grounded-output-v2.txt`,
and provider configuration. `npm run eval` evaluates the same synthetic dataset
with Ollama at `http://127.0.0.1:11434` (`llama3.1` by default, `OLLAMA_MODEL` to
override). This is a separate live-model check, not part of CI.

## Optional local MLflow tracking

Install the `mlflow` CLI (MLflow 3.5 or newer) separately and put it on `PATH`.
MLflow is not an application dependency or required for CI. From the repository
root, run these in separate terminals:

```bash
npm run dev:mlflow   # Start the tracking server and UI at http://127.0.0.1:5000
npm run eval:mlflow  # Rerun the same offline CI gate and record its aggregates
```

The server binds only to `127.0.0.1` and uses ignored local storage:
`data/mlflow/tracking.db` (SQLite) and `data/mlflow/artifacts/` (a local artifact
root; the exporter does not log artifacts). To change the port, set
`MLFLOW_TRACKING_URI=http://127.0.0.1:5050` in **both** terminals before running
the commands. The scripts reject other hosts, credentials, paths, queries, and
fragments. The exporter bypasses proxies and does not follow redirects. Only
use a server you started and trust; don't expose it through port forwarding.

Look for `media-transformer-offline-gate` runs in MLflow's **Default**
experiment. The exporter sends only allowlisted prompt and dataset IDs and
versions, the offline provider and stub model IDs, the Git HEAD commit, and
aggregate gate rates and status. It does not send configuration URLs, credentials,
prompts, transcripts, media, report rows, or artifacts. The separate Promptfoo
report stays in `evals/results/`. A validated threshold regression is logged
as a failed run and still exits nonzero, including when Promptfoo exits `100`
for failed assertions. Missing, invalid, or infrastructure-error reports are
not exported, even if Promptfoo reports a thrown JavaScript grader as an
assertion failure. An earlier report is never reused for tracking.
If tracking fails, `eval:mlflow` exits nonzero and MLflow may retain an incomplete
run. `eval:gate` does not require or contact MLflow.

Run the offline exporter tests (no installed CLI needed) with
`npm run test:eval-mlflow`. Changes to the tracked identities or gate metric
names require reviewing and updating the allowlist in `mlflow.mjs`.

## Explicit external provider evaluation

External evaluation is never run by CI. Opt in only with the configured
synthetic suite. Never upload private media, private prompts, or credentials in
fixtures or evaluation artifacts.

```bash
export MEDIA_TRANSFORMER_EVAL_EXTERNAL=1
export MEDIA_TRANSFORMER_EVAL_MODEL="<provider-model-id>"
export MEDIA_TRANSFORMER_EVAL_API_BASE="https://<provider-host>/v1"
export MEDIA_TRANSFORMER_EVAL_API_KEY="<explicitly-provisioned-key>"
npm run eval:external
```
