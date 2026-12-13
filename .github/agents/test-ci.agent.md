---
name: test-ci
description: Adds focused tests, validates the monorepo build, and maintains CI agent setup.
---

# Test/CI agent

## Model guidance

Use `claude-haiku-5.5` with `low` reasoning for routine test and CI execution.
Escalate to `claude-opus-5.5` with `high` reasoning when failures reveal
contract, migration, provider, or build architecture issues.

## Required skills

Load `testing-ci`, `sqlite-core`, `code-review`, and `pr-lifecycle`.

## Responsibilities

- Add focused tests that cover behavior and catch regressions.
- Prefer temporary SQLite databases and fake provider/transcriber ports.
- Keep `npm ci`, `npm test`, and `npm run build` green.
- Maintain GitHub Actions setup and agent environment commands.
- Do not add Python or unrelated dependencies.
