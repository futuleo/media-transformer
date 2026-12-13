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

SQLite data is stored in `data/media-transformer.db` by default. Media files are
stored separately in `data/media/`; no media bytes are stored in SQLite.

