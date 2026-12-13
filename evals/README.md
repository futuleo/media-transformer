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
