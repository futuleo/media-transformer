# Agent instructions

## Repository goals

- Keep the TypeScript core independent from Nest, CLI, React, and provider SDK types.
- Preserve media privacy: local processing is the default, and external providers require explicit configuration.
- Use SQLite for metadata and local files in `data/media/`; never store media bytes in SQLite.
- Keep pipeline stages resumable and evidence references timestamped.
- Implement features through the shared TypeScript core; delivery surfaces stay thin.
- Use explicit provider adapters and never send external provider traffic without configuration.

## Agent factory

- Read `.github/agents/` for role definitions.
- Load the repository skill named in the role definition before implementation.
- The orchestrator owns scope, dependencies, handoffs, integration, and the final PR.
- Use a separate child session or agent for each independent workstream.
- Backend and frontend agents may implement only their owned surface and shared contracts.
- Reviewer and test agents do not implement fixes unless the orchestrator explicitly reassigns them.

## Required checks

Run from the repository root:

```bash
npm ci
npm test
npm run build
```

Native tools such as ffmpeg or whisper.cpp belong behind TypeScript adapters.
