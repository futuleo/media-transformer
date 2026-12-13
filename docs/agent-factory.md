# Agent factory

The Agent Factory is a development-time coordination system. It does not define
the application's processing stages or the model assets used by those stages.

## Three separate concepts

| Concept                          | What it means                                                                                                                                    | Where it lives                                                                                                                            | Examples                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Repository agents                | Custom Copilot development roles that scope work, edit code, run tests, review changes, and coordinate pull requests                             | `.github/agents/*.agent.md`                                                                                                               | `orchestrator`, `core-pipeline`, `reviewer`, `test-ci`                                                 |
| Runtime application architecture | Application components that import sources, process media, retain data, call configured providers, validate evidence, and expose API/UI outcomes | `packages/core`, `packages/adapters`, `apps/api`, `apps/admin`, `apps/cli`, `data/media` and SQLite metadata                              | source ingestion, pipeline stages, SQLite/FTS, RAG, evidence validation, provider adapters, API and UI |
| AI assets                        | Versioned prompt/model inputs and evaluation data used by the application or quality gate                                                        | `packages/core/src/prompts.ts`, `evals/prompts`, `evals/fixtures`, `evals/config`, `evals/promptfoo*.yaml`, `evals/threshold-policy.json` | prompt packs, format profiles, datasets, Promptfoo suites, threshold policies, MLflow metadata         |

These categories must not be renamed into one another:

- A source, outcome, prompt profile, provider, evidence validator, or RAG stage
  is not a repository agent.
- A repository agent does not execute inside the media pipeline or appear in a
  runtime job.
- AI assets are configuration and test data. They do not coordinate repository
  work and are not custom agent definitions.

See [Concept boundaries](architecture/concept-boundaries.md) for the source
inventory and links to detailed architecture.

## 1. Repository agents

```mermaid
flowchart TD
  Request[Repository task] --> Orchestrator[orchestrator]
  Orchestrator --> Core[core-pipeline]
  Orchestrator --> API[nest-backend]
  Orchestrator --> UI[react-fsd / ui-ux-designer]
  Orchestrator --> Adapters[media-ai]
  Orchestrator --> AI[ai-engineer / senior-ai-engineer]
  Orchestrator --> Eval[eval-engineer]
  Core --> Review[reviewer]
  API --> Review
  UI --> Review
  Adapters --> Review
  AI --> Review
  Eval --> Review
  Review --> Test[test-ci]
  Test --> Docs[documentation-maintainer]
  Docs --> PR[Scoped branch and PR]
```

| Agent                      | Primary repository scope                                                     | Required skills                                                                            |
| -------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `orchestrator`             | Scope work, create handoffs, coordinate branches/sessions, integrate PRs     | `pr-lifecycle`, `code-review`, `testing-ci`                                                |
| `core-pipeline`            | Framework-neutral pipeline, state, evidence and output contracts             | `media-pipeline`, `sqlite-core`, `testing-ci`                                              |
| `nest-backend`             | Nest API controllers, DTOs and application services                          | `nest-backend`, `testing-ci`                                                               |
| `react-fsd`                | Admin React implementation using Feature-Sliced Design                       | `react-fsd`, `testing-ci`                                                                  |
| `ui-ux-designer`           | Screen flow, information hierarchy, interaction and accessibility states     | `ui-ux-design`, `react-fsd`, `testing-ci`, `pr-lifecycle`                                  |
| `media-ai`                 | Whisper/ffmpeg/media adapters and provider boundary                          | `media-pipeline`, `local-ai-providers`                                                     |
| `reviewer`                 | Read-only diff review for correctness, privacy and contracts                 | `code-review`, `testing-ci`                                                                |
| `test-ci`                  | Focused tests, TypeScript builds and CI setup                                | `testing-ci`, `sqlite-core`, `code-review`                                                 |
| `ai-engineer`              | Prompt packs, format profiles and evidence-grounded AI behavior              | `prompt-engineering`, `media-pipeline`, `local-ai-providers`                               |
| `eval-engineer`            | Prompt/model evaluation suites and quality gates                             | `model-evaluation`, `prompt-engineering`, `testing-ci`                                     |
| `senior-ai-engineer`       | AI architecture, contracts, evidence/privacy standards and run/eval guidance | `prompt-engineering`, `media-pipeline`, `local-ai-providers`, `testing-ci`, `pr-lifecycle` |
| `documentation-maintainer` | Source-backed, narrow documentation drift updates                            | `documentation-maintainer`, `prompt-engineering`, `pr-lifecycle`, `testing-ci`             |

Source: `.github/agents/*.agent.md`. Repository skills are source files under
`.github/skills/`; the role definition names the skills applicable to that role.

## 2. Runtime application architecture

```mermaid
flowchart LR
  Source[Source import] --> Ingest[Upload / captions / text adapters]
  Ingest --> Pipeline[Resumable core pipeline]
  Pipeline --> Storage[(SQLite metadata and FTS)]
  Pipeline --> Media[(data/media)]
  Storage --> RAG[RAG / bounded context]
  RAG --> Prompt[Prompt and format profile construction]
  Prompt --> Provider[Configured provider adapter]
  Provider --> Evidence[Timestamped evidence validation]
  Evidence --> Outcome[API and UI outcome]
  Storage --> Outcome
  Media -->|Pending until job is complete| Retention[Retention and cleanup]
```

Runtime components include source import and adapters, the framework-neutral core
pipeline, SQLite metadata and FTS, RAG and hierarchical summaries, prompt and
format-profile construction, explicit provider adapters, evidence validation,
media retention, the Nest API, the CLI, and the React administration UI.

These components execute application code or provider calls at runtime. Repository
agents are not entries in this graph. Outcome/source terminology describes
product data and screens; it is not an agent role.

Source: `packages/core/`, `packages/adapters/`, `apps/api/`, `apps/cli/`,
`apps/admin/src/`, `data/media/`, and `docs/architecture/`.

## 3. Prompt and evaluation assets

```mermaid
flowchart LR
  Pack[Prompt pack and format profiles] --> Render[Grounded prompt rendering]
  Dataset[Synthetic evaluation fixtures] --> Render
  Render --> CIProvider[Deterministic Promptfoo provider]
  Render --> LiveProvider[Explicit local/live provider]
  CIProvider --> Assertions[Promptfoo assertions]
  LiveProvider --> Assertions
  Assertions --> Gate[Threshold gate]
  Gate --> Report[Promptfoo report]
  Gate --> MLflow[Optional local MLflow metadata]
```

AI assets include:

- prompt pack versions and format profiles in `packages/core/src/prompts.ts`;
- grounded prompt text in `evals/prompts/`;
- synthetic fixture datasets in `evals/fixtures/`;
- model/provider configuration in `evals/config/models.json`;
- quality thresholds in `evals/config/thresholds.json` and
  `evals/threshold-policy.json`;
- Promptfoo suites in `evals/promptfoo*.yaml`;
- optional local MLflow run metadata and aggregate gate metrics.

Prompt and evaluation assets configure generation or measure quality. They are
not agents, runtime services, or repository work roles.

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
