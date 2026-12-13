---
name: model-evaluation
description: Build reproducible LLM and transcript evaluation suites using open-source promptfoo.
---

# Model evaluation

## Tooling

Use open-source `promptfoo` for prompt/model/format comparison. It runs in Node,
works with local-compatible APIs, and does not require Python in the application runtime.

## Test suites

- synthetic and licensed transcript fixtures;
- short and long-form timestamp edge cases;
- checklist, presentation, training, summary, and research formats;
- evidence grounding and citation coverage;
- hallucination/unsupported claim checks;
- provider/model swapping and JSON parse failures.

## Metrics

- valid JSON/schema rate;
- evidence coverage;
- invalid citation/timestamp rate;
- factuality against fixture labels;
- section completeness;
- output length and latency;
- provider cost when externally enabled.

## Release policy

Do not promote a prompt/model combination unless its eval suite passes thresholds
stored in the repository. Record model identity, prompt version, dataset version,
and provider configuration.
