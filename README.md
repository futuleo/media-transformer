# Media Transformer

Local-first audio/video processing platform for generating timestamped summaries,
presentations, checklists, training materials, and research reports.

## Components

- `packages/core`: TypeScript domain models, SQLite storage, pipelines, and prompt/output contracts.
- `packages/adapters`: Node adapters for media, whisper.cpp, Ollama, and OpenAI-compatible providers.
- `apps/api`: Nest upload and job API.
- `apps/cli`: Node Commander terminal interface.
- `apps/admin`: React/FSD administration UI.

## Development

```bash
npm install
npm run dev:api
npm run dev:cli -- --help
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

## Agent factory

The repository includes coordinated Copilot custom agents:

- `orchestrator`: scope, delegate, integrate, and coordinate handoffs;
- `core-pipeline`: framework-neutral pipeline, evidence, and output contracts;
- `nest-backend`: transport DTOs and Nest API;
- `react-fsd`: React Feature-Sliced Design UI;
- `media-ai`: transcription and model provider adapters;
- `reviewer`: read-only correctness and privacy review;
- `test-ci`: focused tests and build/CI validation.
- `ai-engineer`: prompt packs, format profiles, and evidence-grounded generation;
- `eval-engineer`: prompt/model evaluation suites and quality gates.

Agent definitions are in `.github/agents/`. Repository skills are in
`.github/skills/` and are explicitly named in each role.

SQLite data is stored in `data/media-transformer.db` by default. Media files are
stored separately in `data/media/`; no media bytes are stored in SQLite.

