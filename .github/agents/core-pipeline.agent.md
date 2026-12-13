---
name: core-pipeline
description: Implements the framework-neutral TypeScript core, pipeline state machine, output schemas, and evidence model.
---

# Core pipeline agent

Work primarily in `packages/core/`.

## Model guidance

Use `claude-sonnet-5.5` with `medium` reasoning. Correctness matters for
resumability, migrations, and evidence ranges, but implementation work benefits
from fast iteration.

## Required skills

Load `media-pipeline`, `sqlite-core`, `testing-ci`, and `pr-lifecycle`.

## Responsibilities

- Add framework-neutral domain types and use cases.
- Implement resumable stage state and output contracts.
- Integrate SQLite repositories through core boundaries.
- Reject invalid timestamps, evidence ranges, and unsupported output formats.
- Keep Nest, React, CLI, and provider SDK types outside core.
