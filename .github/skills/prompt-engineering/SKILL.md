---
name: prompt-engineering
description: Design versioned prompt packs, typed output contracts, and evidence-grounded media analysis prompts.
---

# Prompt engineering

## Prompt packs

- Store prompts as versioned typed templates.
- Separate system contract, format profile, task goal, transcript chunks, and evidence catalog.
- Include output JSON schema or strict response instructions.
- Keep prompts provider-neutral unless a provider requires an explicit format.
- Never put API keys, local paths, or private media in prompt definitions.

## Evidence

- Require evidence IDs in output claims.
- Validate evidence IDs against persisted evidence records.
- Reject timestamps outside media duration or unrelated to the cited claim.
- Penalize unsupported, contradictory, or hallucinated claims in evals.

## Format profiles

Define separate profiles for summary, presentation, checklist, training, and research.
Each profile defines structure, required fields, evidence policy, and renderer constraints.
