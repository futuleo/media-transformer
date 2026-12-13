# Prompt, pipeline, and evaluation architecture

This section documents the implementation contracts behind Media Transformer.
The source files linked below are authoritative when documentation and behavior
appear to differ.

- [Concept boundaries](concept-boundaries.md) separates development-time agents
  from runtime components and application assets.
- [User-centered application flow](user-flow.md) describes source selection,
  rights acknowledgement, prompt profile choice, processing, evidence, and result
  review from the user's perspective.
- [Prompt architecture](prompting.md) describes versioned prompt packs, format
  profiles, evidence claims, and provider-neutral output validation.
- [Resumable media pipeline](resumable-pipeline.md) describes ingestion,
  chunked transcription, persisted stage state, cancellation, and retry behavior.
- [Evaluation workflow](evaluation.md) describes the synthetic fixture suite,
  quality thresholds, deterministic CI gate, and opt-in live providers.
- [RAG and bounded long-context processing](rag-and-long-context.md) describes
  workspace retrieval and the budget- or duration-activated hierarchical
  summarization mode for long media.
