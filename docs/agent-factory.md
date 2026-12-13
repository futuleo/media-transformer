# Agent factory

Use one or more specialized agents instead of assigning the full monorepo to a
single general agent.

## Roles

| Agent | Primary scope | Required skills |
|---|---|---|
| orchestrator | Scope and integration | code-review, testing-ci |
| core-pipeline | `packages/core` | media-pipeline, sqlite-core, testing-ci |
| nest-backend | `apps/api` | nest-backend, testing-ci |
| react-fsd | `apps/admin/src` | react-fsd, testing-ci |
| media-ai | `packages/adapters` | media-pipeline, local-ai-providers |
| reviewer | Read-only diff review | code-review, testing-ci |
| test-ci | Tests and GitHub Actions | testing-ci, sqlite-core, code-review |

## Workflow

1. The orchestrator splits the request into workstreams and shared contracts.
2. Core and adapter agents define the contracts.
3. Nest and React agents implement against those contracts independently.
4. Test/CI validates behavior and reproducible checks.
5. Reviewer performs a read-only review.
6. The orchestrator integrates and reports the final result.

## Branch/session rule

Use a separate branch and session for independent workstreams. Keep backend and
frontend changes coupled only when a shared contract can block either side.
