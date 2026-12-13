# Evaluation suite

The repository uses open-source `promptfoo` for prompt, model, and provider evaluations.

The suite is intended to remain local-first:

- fixture transcripts and expected evidence are checked into this directory;
- private or licensed media is never committed;
- external providers are opt-in;
- model, prompt, dataset, provider, and threshold versions are recorded.

Minimum suite:

- output JSON validity;
- evidence ID coverage;
- timestamp bounds;
- unsupported claim detection;
- output format completeness;
- local provider availability;
- external provider fallback policy.

## Reproducible metadata

- `fixtures/dataset-v2.json`: synthetic, private-media-free test data with exact,
  semantic, and structured expected outputs.
- `prompts/grounded-output-v1.txt`: versioned prompt contract.
- `config/models.json`: prompt, dataset, provider, and model metadata.
- `config/thresholds.json`: release quality thresholds, including exact match,
  semantic match, structured match, format match, and end-to-end pass rate.

## Local evaluation

```bash
npm run eval
npm run eval:gate
```

`npm run eval:gate` executes the deterministic Promptfoo CI suite and rejects
metric regressions against `config/thresholds.json`.
The live Ollama suite uses `http://127.0.0.1:11434` with `llama3.1`.
No private media or private prompts are uploaded.

## Explicit external provider evaluation

External traffic is off by default. Opt in only for explicitly configured,
non-private test content:

```bash
export MEDIA_TRANSFORMER_EVAL_EXTERNAL=1
export MEDIA_TRANSFORMER_EVAL_MODEL="<provider-model-id>"
export MEDIA_TRANSFORMER_EVAL_API_BASE="https://<provider-host>/v1"
export MEDIA_TRANSFORMER_EVAL_API_KEY="<explicitly-provisioned-key>"
npm run eval:external
```

The external suite is never run automatically by CI.
