# Evaluation workflow

Media Transformer uses Promptfoo for prompt, provider, and evidence-quality
evaluation. The suite is synthetic and local-first; external provider traffic
requires explicit opt-in.

```mermaid
flowchart TD
  Fixtures[Load synthetic fixtures] --> Prompt[Versioned grounded prompt]
  Prompt --> Provider[Deterministic or local provider]
  Provider --> Output[Model JSON output]
  Output --> Exact[Exact match]
  Output --> Semantic[Semantic labels]
  Output --> Structured[Sections and evidence IDs]
  Exact --> Gate[Quality gate]
  Semantic --> Gate
  Structured --> Gate
  Gate -->|All thresholds pass| Pass[Evaluation passes]
  Gate -->|Threshold fails| Fail[Evaluation fails]
```

## Fixture data

`evals/fixtures/dataset-v3.json` contains the named synthetic dataset. Every
fixture declares the prompt inputs, required citations, unsupported-claim labels,
and either a verbatim target or accepted semantic phrase alternatives. Promptfoo
receives the prompt inputs separately from the assertion expectations.

The grounded prompt is versioned at
`evals/prompts/grounded-output-v2.txt`. Prompt and dataset metadata are recorded
in `evals/config/models.json`, and release thresholds are recorded in
`evals/config/thresholds.json`.

Sources: `evals/README.md`,
`evals/fixtures/dataset-v3.json`,
`evals/prompts/grounded-output-v2.txt`,
`evals/config/models.json`,
`evals/config/thresholds.json`.

## Match and quality metrics

The deterministic CI suite uses an extractive stub that builds its response
from the rendered evidence catalog, without live model traffic or access to
expected answers. The quality gate evaluates:

- exact, semantic, structured, and required-format matches;
- valid JSON and Promptfoo case pass rates;
- evidence coverage and section completeness;
- unsupported claims;
- invalid citations; and
- invalid or out-of-duration timestamps.

The policy requires 100% for positive checks and 0% for unsupported claims,
invalid citations, and invalid timestamp mentions. It also requires a minimum
sample count per metric. These label-based checks and negative controls detect
regressions in the eval contract; they are not a live model quality score.

Sources: `evals/promptfoo.ci.yaml`,
`evals/assertions.mjs`,
`evals/gate.mjs`,
`evals/config/thresholds.json`.

## Commands

```bash
npm run eval
npm run eval:gate
```

`npm run eval` runs the broader configured suite, including the local Ollama
provider. `npm run eval:gate` runs the deterministic Promptfoo CI suite and
checks the exported result against the fixture and threshold files.
CI also runs `npm test` to cover the product paths (ingestion, retrieval,
hierarchical summaries, citation validation, and UI states) independently of the
Promptfoo contract.

The external suite is opt-in and never runs automatically in CI:

```bash
export MEDIA_TRANSFORMER_EVAL_EXTERNAL=1
export MEDIA_TRANSFORMER_EVAL_MODEL="<provider-model-id>"
export MEDIA_TRANSFORMER_EVAL_API_BASE="https://<provider-host>/v1"
export MEDIA_TRANSFORMER_EVAL_API_KEY="<explicitly-provisioned-key>"
npm run eval:external
```

External evaluation must use synthetic or licensed content; private media and
private prompts must not be sent to an external provider.
