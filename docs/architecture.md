# Architecture

The system uses a shared TypeScript core and thin delivery surfaces.

```mermaid
flowchart LR
  Admin[apps/admin React FSD] -->|HTTP| API[apps/api Nest]
  CLI[apps/cli Commander] --> Core
  API --> Core[packages/core]
  Core --> Ports[Typed ports]
  Ports --> Adapters[packages/adapters]
  Adapters --> Whisper[whisper.cpp]
  Adapters --> Ollama[Ollama]
  Adapters --> Compatible[OpenAI-compatible endpoint]
  Core --> SQLite[(SQLite metadata)]
  Core --> Media[(data/media)]
```

The core owns domain models, stage contracts, persistence, evidence, and output
schemas. API, CLI, and UI never call provider SDKs directly.

## Component contracts

- `packages/core` owns framework-neutral jobs, media, transcript segments,
  evidence, prompt profiles, validation, and SQLite persistence.
- `packages/adapters` implements `Transcriber`, `ChatProvider`, media, and
  YouTube adapter behavior behind core ports.
- `apps/api` owns HTTP validation, upload/import handling, queues, and job
  DTO/transport contracts.
- `apps/cli` invokes core use cases and adapters; it does not define separate
  domain behavior.
- `apps/admin` uses Feature-Sliced Design and the API's shared HTTP contracts.

## Pipeline

```mermaid
flowchart TD
  Ingest[ingest] --> Transcribe[transcribe]
  Transcribe --> Analyze[analyze]
  Analyze --> Generate[generate]
  Generate --> Render[render]
```

The implemented pipeline stages are:

1. ingest
2. transcribe
3. analyze
4. generate
5. render

Transcription chunks are persisted and use bounded 300-second windows with a
2-second overlap. Evidence is created from transcript segments and must fit the
media duration. Provider output is parsed and validated before artifact
completion.

Stage state includes status and structured progress/error information. Running
API jobs are requeued after restart; cancelled jobs stop at pipeline boundaries.

## Local run

```bash
npm ci
```

Export variables from `.env.example` in the shell where each Node process
starts. The application reads `process.env` directly. Start the API and admin
in separate terminals:

```bash
npm run dev:api
npm run dev:admin
```

Use another terminal for the CLI:

```bash
npm run dev:cli -- --help
```

See `docs/provider-adapters.md` for Ollama, whisper.cpp, OpenAI-compatible,
YouTube, and live-provider caveats.

## Verification

```bash
npm test
npm run build
npm run test:e2e
npm run eval:gate
```

SQLite metadata is stored in `data/media-transformer.db` by default. Media bytes
are stored separately in `data/media/`; override both through
`MEDIA_TRANSFORMER_DATA_DIR` for API storage. The CLI currently uses
`./data` relative to `apps/cli` and does not read that environment override.
