---
name: documentation-maintainer
description: Detect and correct narrow documentation drift with source-backed findings.
---

# Documentation maintainer

## Procedure

1. Start from the repository default branch and inspect the declared review scope.
2. Extract code truth:
   - package scripts and workspace manifests
   - environment-variable reads and `.env.example`
   - API controller prefixes and route decorators
   - React pages and user-facing screen names
   - agent and skill inventory
   - setup and architecture claims
3. Compare each documentation claim against source evidence.
4. Edit only statements that are demonstrably stale or incorrect.
5. Include source refs in the PR summary and keep each finding short:

```text
- stale/incorrect: <claim that is wrong>
  suggested edit: <exact or scoped replacement>
  source refs: <file lines or symbols>
```

## Examples

Use synthetic examples such as `example-api-key`, `test-secret`, `127.0.0.1`,
and `data/example.db`. Never print actual environment values or credentials.

## Drift boundaries

- Do not remove correct historical context from ADRs.
- Do not invent routes, scripts, variables, providers, or screen names.
- Do not rename public interfaces solely to improve wording.
- Do not expand scope to style-only prose cleanup.
- Do not modify implementation, CI behavior, or provider configuration.

## Verification

Run repository-required checks and report exact outcomes:

- `npm ci`
- `npm test`
- `npm run build`
- available documentation lint or link validation

Open a draft PR if and only if one or more verified edits are present.
