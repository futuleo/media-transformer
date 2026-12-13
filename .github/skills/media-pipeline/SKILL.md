---
name: media-pipeline
description: Implement resumable media ingest, transcription, chunking, indexing, and timestamp evidence.
---

# Media pipeline

## Stage contract

Every stage must have:

- stable stage name;
- queued/running/completed/failed state;
- input/output hashes;
- provider/model version;
- progress;
- structured error;
- retryable status.

## Long-media rules

- Process transcript and media in bounded chunks.
- Persist completed chunks before continuing.
- Resume completed stages and avoid rerunning stored work.
- Preserve absolute media timestamps across chunk boundaries.
- Deduplicate overlapping chunk text and evidence.
- Validate every evidence range against media duration.
