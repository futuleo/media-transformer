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

`evals/fixtures/dataset-v2.json` contains the named fixture dataset. Every
fixture declares a format, goal, media duration, evidence catalog, required
evidence IDs, required section, unsupported claim label, and expected exact,
semantic, or structured result.

The grounded prompt is versioned at
`evals/prompts/grounded-output-v1.txt`. Prompt and dataset metadata is recorded
in `evals/config/models.json`, and release thresholds are recorded in
`evals/config/thresholds.json`.

Sources: `evals/README.md`,
`evals/fixtures/dataset-v2.json`,
`evals/prompts/grounded-output-v1.txt`,
`evals/config/models.json`,
`evals/config/thresholds.json`.

## Match and quality metrics

The deterministic CI suite uses a provider that returns a fixture response
without live model traffic. The quality gate evaluates:

- exact, semantic, structured, and required-format matches;
- valid JSON and end-to-end pass rates;
- evidence coverage and section completeness;
- unsupported claims;
- invalid citations; and
- invalid or out-of-duration timestamps.

The current release policy requires 100% for exact, semantic, structured,
format, end-to-end, valid JSON, evidence coverage, and section completeness.
Unsupported claims, invalid citations, and invalid timestamps must remain at 0%.

Sources: `evals/promptfoo.ci.yaml`,
`evals/assertions.js`,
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
