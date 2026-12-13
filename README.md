# Media Transformer

Local-first audio/video processing platform for generating timestamped summaries,
presentations, checklists, training materials, and research reports.

## Components

- `packages/core`: TypeScript domain models, SQLite storage, pipelines, and prompt/output contracts.
- `packages/adapters`: Node adapters for media, whisper.cpp, Ollama, and OpenAI-compatible providers.
- `apps/api`: Nest upload and job API.
- `apps/cli`: Node Commander terminal interface.
- `apps/admin`: React/FSD administration UI.

## Local development

Requirements: Node.js 22 or later, npm, and an installed native toolchain when
using real media transcription.

```bash
npm ci
```

Copy the variables you need into your shell environment using
`.env.example` as the reference; the Node processes read `process.env`
directly. Start the API and admin in separate terminals:

```bash
npm run dev:api
npm run dev:admin
```

## Local environment

Copy `.env.example` to `.env` at the repository root:

```bash
cp .env.example .env
```

Defaults already point at local Ollama and whisper.cpp:

```text
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=llama3.1
WHISPER_CPP_BINARY=whisper-cli
WHISPER_MODEL=models/ggml-base.en.bin
```

Start Ollama and pull the model:

```bash
ollama serve
ollama pull llama3.1
```

Real transcription requires `ffmpeg`, `ffprobe`, a whisper.cpp binary, and a
model. Set
`WHISPER_CPP_BINARY` and `WHISPER_MODEL` from `.env.example`, or use the
defaults `whisper-cli` and `models/ggml-base.en.bin`. Native binaries and
provider endpoints are adapter configuration, not application dependencies.

Provider and storage environment variables:

| Variable                                   | Default                    | Purpose                                                                                                                                            |
| ------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                     | `8000`                     | API port                                                                                                                                           |
| `MEDIA_TRANSFORMER_DATA_DIR`               | `data`                     | API SQLite and local media directory                                                                                                               |
| `MEDIA_TRANSFORMER_PENDING_MEDIA_LIMIT_GB` | `100`                      | Aggregate retained-source limit per workspace; pending bytes plus an upload batch must be ≤ limit (1 GB = 10^9 bytes). Invalid values fail startup |
| `MEDIA_TRANSFORMER_MAX_FILE_BYTES`         | unset                      | Optional per-file cap in bytes (no per-file limit by default)                                                                                      |
| `OLLAMA_URL`                               | `http://127.0.0.1:11434`   | Ollama endpoint                                                                                                                                    |
| `OLLAMA_MODEL`                             | `llama3.1`                 | Ollama model                                                                                                                                       |
| `OPENAI_COMPATIBLE_URL`                    | `http://127.0.0.1:1234/v1` | OpenAI-compatible endpoint                                                                                                                         |
| `OPENAI_COMPATIBLE_MODEL`                  | `local-model`              | OpenAI-compatible model                                                                                                                            |
| `OPENAI_COMPATIBLE_API_KEY`                | empty                      | Optional explicit bearer token                                                                                                                     |
| `WHISPER_CPP_BINARY`                       | `whisper-cli`              | whisper.cpp executable                                                                                                                             |
| `WHISPER_MODEL`                            | `models/ggml-base.en.bin`  | whisper.cpp model                                                                                                                                  |
| `YOUTUBE_API_KEY`                          | empty                      | YouTube metadata and validation                                                                                                                    |
| `YOUTUBE_ACCESS_TOKEN`                     | empty                      | Authorized YouTube captions                                                                                                                        |

Long-media context policy (see
[RAG and bounded long-context processing](docs/architecture/rag-and-long-context.md)):

| Variable                                    | Default | Purpose                                         |
| ------------------------------------------- | ------- | ----------------------------------------------- |
| `MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS` | `8192`  | Provider context window; sent as Ollama num_ctx |
| `MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS`  | `2048`  | Tokens reserved for the provider response       |
| `MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS`      | `7200`  | Duration that always activates hierarchy        |

The CLI currently stores data under `./data` relative to its working directory;
the `dev:cli` script runs from `apps/cli`, while the API data directory is
controlled separately. The CLI does not currently read
`MEDIA_TRANSFORMER_DATA_DIR`, so the two surfaces use separate default stores
unless the CLI is changed.

## Verification

```bash
npm ci
npm test
npm run build
npm run test:e2e
npm run eval:gate
```

`npm run eval:gate` is the deterministic evidence-quality gate used by CI.
`npm run eval` runs the broader local suite. External live-provider evaluation
requires explicit opt-in environment variables; see `docs/provider-adapters.md`
and `evals/README.md`.

To track offline gate results locally, see
[optional MLflow tracking](evals/README.md#optional-local-mlflow-tracking).

## Technical documentation

- [Prompt, pipeline, and evaluation architecture](docs/architecture/README.md)
- [Concept boundaries](docs/architecture/concept-boundaries.md)
- [User-centered application flow](docs/architecture/user-flow.md)
- [Prompt architecture](docs/architecture/prompting.md)
- [Resumable media pipeline](docs/architecture/resumable-pipeline.md)
- [Evaluation workflow](docs/architecture/evaluation.md)
- [RAG and bounded long-context processing](docs/architecture/rag-and-long-context.md)

```mermaid
flowchart LR
  UI[apps/admin React UI] --> API[apps/api Nest API]
  CLI[apps/cli] --> Core
  API --> Core[packages/core]
  Core --> Adapters[packages/adapters]
  Adapters --> Local[Ollama or whisper.cpp]
  Adapters --> OptIn[OpenAI-compatible endpoint]
  Core --> SQLite[(SQLite metadata)]
  Core --> Media[(data/media)]
```

## CLI

```bash
npm run dev:api
npm run dev:cli -- providers
npm run dev:cli -- run --file /absolute/path/media.mp4 --goal "Summarize" --format summary --provider ollama
```

## Agent factory

The Agent Factory is not the application architecture and is not a prompt/eval
catalog. It has three distinct concepts:

| Concept              | Meaning                                                                                            | Source                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Repository agents    | Development-time Copilot roles for repository work, reviews, tests and PR coordination             | `.github/agents/*.agent.md`                                     |
| Runtime architecture | Source/adapters, core pipeline, SQLite/RAG, provider adapters, evidence, retention, API and UI     | `packages/core/`, `packages/adapters/`, `apps/*`, `data/media/` |
| AI assets            | Prompt packs/profiles, Promptfoo suites, fixtures, threshold policies and optional MLflow metadata | `packages/core/src/prompts.ts`, `evals/`                        |

Repository agents include `orchestrator`, `core-pipeline`, `nest-backend`,
`react-fsd`, `ui-ux-designer`, `media-ai`, `reviewer`, `test-ci`,
`ai-engineer`, `eval-engineer`, `senior-ai-engineer`, and
`documentation-maintainer`. Sources, outcomes, RAG, provider adapters,
retention, evidence validation, prompts and evaluation suites are runtime or
AI-asset concepts, not agent names.

Full glossary and separate diagrams: [Agent Factory](docs/agent-factory.md)
and [Concept boundaries](docs/architecture/concept-boundaries.md). Repository
skills are in `.github/skills/` and are explicitly named by role definitions.

SQLite data is stored in `data/media-transformer.db` by default. Media files are
stored separately in `data/media/`; no media bytes are stored in SQLite.

## Media retention and upload limits

- Limit unit: per workspace. `POST /media` (one file) and `POST /media/batch` (field `files`) reject with HTTP 413 (`UPLOAD_BATCH_TOO_LARGE`) before writing anything when `retained pending bytes + batch bytes > limit`.
- After a job completes successfully, the original media file is deleted. Transcripts, evidence, chunks, outputs, metadata and the hash are kept; `media.fileStatus` and `source.mediaFileStatus` become `deleted` (with timestamps) and the bytes stop counting as pending.
- Queued, running, failed and cancelled jobs, or unfinished chunk stages, keep the file so retry/resume works. Creating a job on deleted media returns 409 `MEDIA_FILE_DELETED`; downloading it returns 410.

### Upload streaming and recovery

Uploads stream to `data/media/.incoming-*` temp files with a running SHA-256 (no memory buffering). Requests whose `Content-Length` exceeds remaining capacity are rejected with 413 before writing; in-flight bytes are reserved per workspace so concurrent uploads cannot over-admit. Batches are atomic: on any failure every temp file is removed and nothing is persisted. URL and text/PDF imports count toward pending bytes (migration 8 backfills existing media sizes). On startup, orphaned temp files are deleted and completed jobs whose source release was interrupted are reconciled. `DELETE /media/:id?workspaceId=` discards the original of a failed/cancelled job (409 `MEDIA_IN_USE` while a job is queued/running). Downloads return 410 `MEDIA_FILE_DELETED` or 404 `MEDIA_FILE_MISSING`; cleanup errors never expose filesystem paths (`MEDIA_CLEANUP_FAILED`).
