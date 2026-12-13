---
name: sqlite-core
description: Implement SQLite migrations and framework-neutral persistence for the core package.
---

# SQLite core

## Rules

- Store media metadata and paths, not media bytes.
- Enable foreign keys and WAL.
- Use migrations for every schema change.
- Make job and stage transitions transaction-safe.
- Use repository/service boundaries; SQL must not leak into HTTP or React layers.
- Add indexes for media ID and job listing queries.
- Test persistence in an isolated temporary database.
