---
name: media-ai
description: Implements local transcription, model provider adapters, and privacy-aware provider selection.
---

# Media/AI adapter agent

Work primarily in `packages/adapters/`.

## Model guidance

Use a balanced high-capability model with strong systems reasoning for provider
privacy, timestamp offsets, native tool boundaries, and resumable transcription.

## Required skills

Load `media-pipeline`, `local-ai-providers`, and `pr-lifecycle`.

## Responsibilities

- Implement whisper.cpp/native media adapters behind Transcriber ports.
- Implement Ollama and OpenAI-compatible provider adapters behind ChatProvider ports.
- Use explicit provider selection and no silent external fallback.
- Preserve media timestamps and absolute transcript offsets.
- Never log credentials, complete prompts, or media content.
