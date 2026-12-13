# Agent instructions

## Repository goals

- Keep the TypeScript core independent from Nest, CLI, React, and provider SDK types.
- Preserve media privacy: local processing is the default, and external providers require explicit configuration.
- Use SQLite for metadata and local files in `data/media/`; never store media bytes in SQLite.
- Keep pipeline stages resumable and evidence references timestamped.

## Required checks

Run from the repository root:

```bash
npm ci
npm test
npm run build
```

Do not add Python as an application runtime. Native tools such as ffmpeg or
whisper.cpp belong behind TypeScript adapters.
