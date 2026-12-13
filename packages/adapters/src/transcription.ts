import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type {
  TranscriptSegment,
  Transcriber,
  TranscriptionOptions,
  TranscriptionChunk,
} from "@media-transformer/core";

const execFileAsync = promisify(execFile);

interface WhisperSegment {
  start?: number;
  end?: number;
  text?: string;
  offsets?: { from?: number; to?: number };
  timestamps?: { from?: string; to?: string };
}

function parseTimestamp(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /(?:(\d+):)?(\d+):(\d+)(?:[,.](\d+))?/.exec(value);
  if (!match) return undefined;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fraction = match[4] ? Number(`0.${match[4]}`) : 0;
  return hours * 3600 + minutes * 60 + seconds + fraction;
}

function segmentStartSeconds(segment: WhisperSegment): number | undefined {
  if (segment.offsets?.from !== undefined) return segment.offsets.from / 1000;
  if (segment.timestamps?.from !== undefined) return parseTimestamp(segment.timestamps.from);
  if (segment.start !== undefined) return segment.start / 1000;
  return undefined;
}

function segmentEndSeconds(segment: WhisperSegment): number | undefined {
  if (segment.offsets?.to !== undefined) return segment.offsets.to / 1000;
  if (segment.timestamps?.to !== undefined) return parseTimestamp(segment.timestamps.to);
  if (segment.end !== undefined) return segment.end / 1000;
  return undefined;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export class WhisperCppTranscriber implements Transcriber {
  constructor(
    private readonly binary = process.env.WHISPER_CPP_BINARY ?? "whisper-cli",
    private readonly model = process.env.WHISPER_MODEL ?? "models/ggml-base.en.bin",
  ) {}

  async transcribe(
    mediaPath: string,
    mediaId: string,
    options: TranscriptionOptions = {},
  ): Promise<TranscriptSegment[]> {
    const chunkSeconds = Math.max(30, options.chunkSeconds ?? 300);
    const overlapSeconds = Math.max(0, Math.min(30, options.overlapSeconds ?? 2));
    const duration = await this.readMediaDuration(mediaPath);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Unable to determine media duration");
    }

    const mediaBytes = await readFile(mediaPath);
    const mediaHash = createHash("sha256").update(mediaBytes).digest("hex");
    const modelVersion = `${this.binary}:${this.model}`;
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "media-transformer-"));
    const allSegments: TranscriptSegment[] = [];

    try {
      for (let index = 0, start = 0; start < duration; index++, start += chunkSeconds) {
        const end = Math.min(duration, start + chunkSeconds);
        const chunkId = `${mediaId}-chunk-${index}`;
        const inputHash = sha256(
          `${mediaHash}:${index}:${start.toFixed(3)}:${end.toFixed(3)}:${modelVersion}`,
        );
        const existing = options.chunkStore?.getTranscriptionChunk(mediaId, index);
        if (
          existing?.status === "completed" &&
          existing.inputHash === inputHash &&
          existing.outputHash
        ) {
          allSegments.push(...existing.segments);
          continue;
        }

        const chunk: TranscriptionChunk = {
          id: chunkId,
          mediaId,
          chunkIndex: index,
          startSeconds: start,
          endSeconds: end,
          status: "running",
          inputHash,
          provider: "whisper.cpp",
          modelVersion: this.model,
          progress: 0,
          segments: [],
          retryable: true,
        };
        options.chunkStore?.saveTranscriptionChunk(chunk);

        try {
          const chunkPath = join(temporaryDirectory, `chunk-${index}.wav`);
          const extractionStart = Math.max(0, start - overlapSeconds);
          const extractionEnd = Math.min(duration, end + overlapSeconds);
          await execFileAsync("ffmpeg", [
            "-v", "error",
            "-ss", extractionStart.toFixed(3),
            "-i", mediaPath,
            "-t", Math.max(0.001, extractionEnd - extractionStart).toFixed(3),
            "-vn",
            "-acodec", "pcm_s16le",
            "-ar", "16000",
            "-ac", "1",
            "-y",
            chunkPath,
          ], { timeout: 1_800_000 });

          const outputBase = join(temporaryDirectory, `whisper-${index}`);
          await execFileAsync(this.binary, [
            "-m", this.model,
            "-f", chunkPath,
            "--output-json",
            "-of", outputBase,
          ], { timeout: 1_800_000 });

          const result = JSON.parse(
            await readFile(`${outputBase}.json`, "utf8"),
          ) as { transcription?: WhisperSegment[] };
          const segments = (result.transcription ?? []).flatMap((segment, segmentIndex) => {
            const localStart = segmentStartSeconds(segment);
            const localEnd = segmentEndSeconds(segment);
            const text = normalizeText(segment.text ?? "");
            if (localStart === undefined || localEnd === undefined || text.length === 0) {
              return [];
            }
            return [{
              id: `${mediaId}-chunk-${index}-segment-${segmentIndex}`,
              mediaId,
              startSeconds: extractionStart + localStart,
              endSeconds: extractionStart + localEnd,
              text,
            }];
          }).filter((segment) =>
            segment.startSeconds >= extractionStart &&
            segment.endSeconds <= extractionEnd &&
            segment.endSeconds >= segment.startSeconds &&
            segment.endSeconds <= duration,
          );

          chunk.status = "completed";
          chunk.progress = 1;
          chunk.segments = segments;
          chunk.outputHash = sha256(JSON.stringify(segments));
          options.chunkStore?.saveTranscriptionChunk(chunk);
          allSegments.push(...segments);
        } catch (error) {
          chunk.status = "failed";
          chunk.progress = 0;
          chunk.error = error instanceof Error ? error.message : "Native transcription failed";
          chunk.retryable = true;
          options.chunkStore?.saveTranscriptionChunk(chunk);
          throw new Error(`Native transcription failed for media chunk ${index}`);
        }
      }

      return this.deduplicateSegments(allSegments, overlapSeconds);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  private async readMediaDuration(mediaPath: string): Promise<number> {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "json",
      mediaPath,
    ], { timeout: 60_000 });
    const result = JSON.parse(stdout) as { format?: { duration?: string } };
    return Number(result.format?.duration);
  }

  private deduplicateSegments(
    segments: TranscriptSegment[],
    overlapSeconds: number,
  ): TranscriptSegment[] {
    const sorted = [...segments].sort((left, right) =>
      left.startSeconds - right.startSeconds ||
      left.endSeconds - right.endSeconds ||
      left.id.localeCompare(right.id),
    );
    const deduplicated: TranscriptSegment[] = [];
    for (const segment of sorted) {
      const duplicate = deduplicated.find((candidate) =>
        candidate.text === segment.text &&
        Math.abs(candidate.startSeconds - segment.startSeconds) <= overlapSeconds &&
        Math.abs(candidate.endSeconds - segment.endSeconds) <= overlapSeconds,
      );
      if (!duplicate) deduplicated.push(segment);
    }
    return deduplicated;
  }
}
