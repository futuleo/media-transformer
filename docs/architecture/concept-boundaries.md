# Concept boundaries

Media Transformer documentation separates three kinds of concepts that are easy
to mix:

```mermaid
flowchart LR
  subgraph Development
    Agents[Repository custom agents] --> Work[Scoped work and PRs]
  end

  subgraph Application
    Source[Sources] --> Storage[SQLite and FTS]
    Storage --> RAG[RAG retrieval]
    RAG --> Prompt[Prompt and profile construction]
    Prompt --> Provider[Provider adapter]
    Provider --> Evidence[Timestamped evidence validation]
    Evidence --> Output[API and UI output]
  end

  Assets[Prompt profiles and evaluation suites] --> Prompt
  Assets --> Evaluation[Quality gate]
```

## Repository agents

Repository custom agents are development-time roles defined in
`.github/agents/`. They split implementation work, edit files, run skills,
review diffs, validate builds, and coordinate pull requests. Examples include:

- orchestrator;
- core-pipeline;
- nest-backend;
- react-fsd;
- ui-ux-designer;
- media-ai;
- reviewer;
- test-ci;
- ai-engineer;
- eval-engineer;
- senior-ai-engineer;
- documentation-maintainer.

These agents are not runtime services. They do not appear in API jobs, the
SQLite job graph, provider selection, RAG retrieval, or artifact state. They
also are not LLM personas used to process a media source.

Source: `.github/agents/`.

## Runtime application components

The runtime processing graph contains application components:

| Component                   | Responsibility                                                    |
| --------------------------- | ----------------------------------------------------------------- |
| Source ingestion            | Upload local media or import supported captions and text sources  |
| Adapters                    | Whisper, Ollama, OpenAI-compatible, media, and YouTube behavior   |
| SQLite storage              | Jobs, sources, media metadata, chunks, evidence, outputs, and FTS |
| RAG retrieval               | Rank and select workspace transcript/output chunks                |
| Progressive summaries       | Optional bounded summaries for very long media                    |
| Prompt/profile construction | Build a goal, format profile, evidence catalog, and strict schema |
| Provider adapter            | Send the grounded prompt and receive model output                 |
| Evidence validation         | Verify IDs, claim fields, timestamps, media bounds, and format    |
| API and UI                  | User input, rights acknowledgement, job state, and result review  |

Runtime components execute as application code or external provider calls
behind explicit configuration. Repository agents do not replace or define these
runtime components.

Sources: `packages/core/`, `packages/adapters/`, `apps/api/`, `apps/cli/`,
`apps/admin/src/`.

## Prompt and evaluation assets

Prompt profiles and evaluation suites are application or quality assets:

- prompt pack and format profiles in `packages/core/src/prompts.ts`;
- grounded prompt text in `evals/prompts/grounded-output-v2.txt`;
- synthetic fixtures in `evals/fixtures/dataset-v3.json`;
- provider and threshold metadata in `evals/config/`;
- Promptfoo assertions and quality gate in `evals/`.

These assets control prompt construction or validate model behavior. They are
not agents, and they do not execute an orchestration role inside the media
pipeline.
