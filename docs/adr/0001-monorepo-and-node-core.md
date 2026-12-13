# ADR 0001: Monorepo and Node.js shared core

## Status

Accepted

## Decision

Use a Node.js monorepo with a shared TypeScript core, Nest API, Commander CLI,
and React admin.

## Rationale

One TypeScript toolchain keeps the core contracts, API, CLI, and UI aligned.
Native media and whisper.cpp binaries are isolated behind adapter interfaces,
while SQLite remains a local core dependency.
