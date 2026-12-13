# Copilot repository instructions

- Work in the Node.js 22, TypeScript, Nest, React/FSD, and SQLite monorepo.
- Preserve package boundaries: `packages/core` is framework-neutral.
- Nest, CLI, React, and media/provider adapters depend on core contracts.
- Never add Python as an application runtime.
- Native tools such as ffmpeg and whisper.cpp belong behind adapters.
- Run `npm ci`, `npm test`, and `npm run build` before handoff.
- Use repository skills from `.github/skills/` when the task matches their domain.
