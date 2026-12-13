# Evaluation suite

From the repository root, using Node 22:

```bash
npm ci
npm test
npm run build
npm run eval:gate
```

CI runs both complementary suites:

- `npm test` exercises the application contracts with synthetic data: rights
  gating before any YouTube request, authorized caption selection and local VTT
  transcription, UTF-8 and PDF offsets, workspace-scoped text/PDF retrieval,
  top-k RAG and hierarchical-summary provenance, and admin job/output states.
- `npm run eval:gate` runs negative controls and a shared Promptfoo dataset against
  an offline extractive stub. The stub reads only the rendered prompt; exact
  targets, semantic labels, and unsupported claims are kept on the assertion
  side. The gate also checks the actual rendered task, evidence, and grounding
  rules. This checks the eval plumbing and contracts, not live model quality.

The gate matches one result per fixture ID in `fixtures/dataset-v3.json`,
including two distinct summary cases. `config/thresholds.json` requires sample
minimums, 100% pass/coverage rates, and zero known unsupported claims, invalid
citations, or out-of-range timestamp mentions. Semantic and contradiction checks
use fixture-labeled phrases and rebuttals, not a model judge. Seconds ranges,
clock timestamps, and explicit seconds offsets are checked against the cited
range; production tests separately validate typed timestamps and offsets.
The local report is written to `results/promptfoo-ci.json`
with Promptfoo sharing, telemetry, and update checks disabled.

`config/models.json` records the current dataset, `prompts/grounded-output-v2.txt`,
and provider configuration. `npm run eval` evaluates the same synthetic dataset
with Ollama at `http://127.0.0.1:11434` (`llama3.1` by default, `OLLAMA_MODEL` to
override). This is a separate live-model check, not part of CI.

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
