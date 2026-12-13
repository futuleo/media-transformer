---
name: testing-ci
description: Add focused tests and ensure TypeScript and React builds remain reproducible.
---

# Testing and CI

## Required checks

```bash
npm ci
npm test
npm run build
```

## Test priorities

- core pipeline with fake transcriber/provider;
- SQLite persistence and transaction behavior;
- timestamp evidence validation;
- provider selection and failure behavior;
- upload and job API contracts;
- FSD imports and React build.
