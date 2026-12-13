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
- Implementation agents create one focused branch and pull request for their workstream.
- A PR must not merge when tests, CI, or reviewer findings are unresolved.
- The reviewer agent reviews the PR diff and returns only actionable findings.
- The test/CI agent owns verification and must report exact commands and outcomes.
- The orchestrator does not merge without explicit user approval unless the repository is configured for unattended agent merge.
- AI prompt and evaluation changes require the `ai-engineer` and `eval-engineer` roles.
- Prompt variants and evaluation datasets are versioned and never contain real secrets or private media.
- Use a separate child session or agent for each independent workstream.
- Backend and frontend agents may implement only their owned surface and shared contracts.
- Reviewer and test agents do not implement fixes unless the orchestrator explicitly reassigns them.

## Model routing

- **Strong reasoning:** orchestrator, senior AI engineer, reviewer, AI engineer,
  eval engineer, and UI/UX designer.
- **Balanced high-capability:** core pipeline, Nest backend, React/FSD, and
  media/AI adapters.
- **Fast:** test/CI and documentation maintainer for routine execution.
- Escalate to strong reasoning when a fast or balanced agent encounters a
  cross-contract, architecture, evaluation, privacy, or evidence ambiguity.

## Required checks

Run from the repository root:

```bash
npm ci
npm test
npm run build
```

Native tools such as ffmpeg or whisper.cpp belong behind TypeScript adapters.
