# Agent factory

Use one or more specialized agents instead of assigning the full monorepo to a
single general agent.

This is a development-time coordination system. The custom agents below are
repository roles used to scope work, edit code, run checks, review diffs, and
coordinate branches or pull requests. They are not runtime services, LLM
personas, media pipeline stages, RAG components, or provider implementations.
Media processing components and application assets are documented separately in
[Concept boundaries](architecture/concept-boundaries.md).

## Concept boundary

| Category           | Examples                                                                                                          | When it exists                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Repository agents  | orchestrator, core-pipeline, UI, reviewer, test/CI, documentation roles                                           | Development sessions and pull request workflows |
| Runtime components | source ingestion, SQLite/FTS, RAG retrieval, prompt construction, provider adapters, evidence validation, API, UI | Application execution                           |
| Application assets | prompt profiles, prompt packs, evaluation fixtures, threshold policies                                            | Repository code and evaluation runs             |

Repository agents may edit or coordinate these components, but they do not become
part of the media-processing graph. Prompt profiles and evaluation suites are
configuration and test assets; they are not agents.

## Roles

| Agent                    | Primary scope                                                               | Required skills                                                                  |
| ------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| orchestrator             | Scope and integration                                                       | code-review, testing-ci                                                          |
| core-pipeline            | `packages/core`                                                             | media-pipeline, sqlite-core, testing-ci                                          |
| nest-backend             | `apps/api`                                                                  | nest-backend, testing-ci                                                         |
| react-fsd                | `apps/admin/src`                                                            | react-fsd, testing-ci                                                            |
| ui-ux-designer           | `docs/ui-ux.md`, `apps/admin/src` design surfaces                           | ui-ux-design, react-fsd, testing-ci, pr-lifecycle                                |
| media-ai                 | `packages/adapters`                                                         | media-pipeline, local-ai-providers                                               |
| reviewer                 | Read-only diff review                                                       | code-review, testing-ci                                                          |
| test-ci                  | Tests and GitHub Actions                                                    | testing-ci, sqlite-core, code-review                                             |
| ai-engineer              | Prompt packs and AI pipeline behavior                                       | prompt-engineering, media-pipeline, local-ai-providers                           |
| eval-engineer            | Prompt/model evaluation and quality gates                                   | model-evaluation, prompt-engineering, testing-ci                                 |
| senior-ai-engineer       | Architecture, contracts, diagrams, standards, and run/eval/privacy guidance | prompt-engineering, media-pipeline, local-ai-providers, testing-ci, pr-lifecycle |
| documentation-maintainer | Source-backed documentation drift updates                                   | documentation-maintainer, prompt-engineering, pr-lifecycle, testing-ci           |

## Pull request lifecycle

Each implementation agent owns a feature branch and draft PR. The PR is marked
ready only after tests/build pass and the reviewer has no unresolved findings.
The orchestrator links PRs and blocks merge until CI and review are complete.

## Workflow

1. The orchestrator splits the request into workstreams and shared contracts.
2. Core and adapter agents define the contracts.
3. Nest and React agents implement against those contracts independently.
4. Test/CI validates behavior and reproducible checks.
5. Reviewer performs a read-only review.
6. Documentation maintainer checks repository docs against source truth.
7. The orchestrator integrates and reports the final result.

## Branch/session rule

Use a separate branch and session for independent workstreams. Keep backend and
frontend changes coupled only when a shared contract can block either side.
