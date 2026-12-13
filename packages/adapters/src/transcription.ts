import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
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

function isValidCachedSegment(
  segment: unknown,
  mediaId: string,
  chunkStartSeconds: number,
  chunkEndSeconds: number,
  mediaDurationSeconds: number,
): segment is TranscriptSegment {
  if (typeof segment !== "object" || segment === null) return false;
  const candidate = segment as Partial<TranscriptSegment>;
  if (
    typeof candidate.mediaId !== "string" ||
    typeof candidate.text !== "string" ||
    typeof candidate.startSeconds !== "number" ||
    typeof candidate.endSeconds !== "number" ||
    candidate.text.trim().length === 0
  ) {
    return false;
  }
  if (candidate.mediaId !== mediaId) return false;
  const midpoint = candidate.startSeconds + (candidate.endSeconds - candidate.startSeconds) / 2;
  return (
    Number.isFinite(candidate.startSeconds) &&
    Number.isFinite(candidate.endSeconds) &&
    candidate.startSeconds >= 0 &&
    candidate.endSeconds >= candidate.startSeconds &&
    candidate.endSeconds <= mediaDurationSeconds &&
    midpoint >= chunkStartSeconds &&
    midpoint < chunkEndSeconds
  );
}

export class WhisperCppTranscriber implements Transcriber {
  constructor(
    private readonly binary = process.env.WHISPER_CPP_BINARY ?? "whisper-cli",
    private model = process.env.WHISPER_MODEL ?? "models/ggml-base.en.bin",
  ) {
    this.model = this.resolveModelPath(model);
  }

  private resolveModelPath(model: string): string {
    if (model.startsWith("/") || existsSync(model)) return resolve(model);
    const candidates = [
      resolve(process.cwd(), model),
      resolve(process.cwd(), "..", model),
      resolve(process.cwd(), "..", "..", model),
    ];
    return candidates.find((candidate) => existsSync(candidate)) ?? resolve(model);
  }

  async transcribe(
    mediaPath: string,
    mediaId: string,
    options: TranscriptionOptions = {},
  ): Promise<TranscriptSegment[]> {
    const requestedChunkSeconds = options.chunkSeconds ?? 300;
    const chunkSeconds = Number.isFinite(requestedChunkSeconds)
      ? Math.min(300, Math.max(30, requestedChunkSeconds))
      : 300;
    const requestedOverlapSeconds = options.overlapSeconds ?? 2;
    const overlapSeconds = Number.isFinite(requestedOverlapSeconds)
      ? Math.min(30, Math.max(0, requestedOverlapSeconds))
      : 2;
    const duration = await this.readMediaDuration(mediaPath, options.signal);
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
        const extractionStart = Math.max(0, start - overlapSeconds);
        const extractionEnd = Math.min(duration, end + overlapSeconds);
        const inputHash = sha256(
          `${mediaHash}:${index}:${start.toFixed(3)}:${end.toFixed(3)}:` +
            `${extractionStart.toFixed(3)}:${extractionEnd.toFixed(3)}:` +
            `${overlapSeconds.toFixed(3)}:${modelVersion}`,
        );
        const existing = options.chunkStore?.getTranscriptionChunk(mediaId, index);
        if (
          existing?.status === "completed" &&
          existing.inputHash === inputHash &&
          existing.outputHash &&
          existing.outputHash === sha256(JSON.stringify(existing.segments)) &&
          existing.segments.every((segment) =>
            isValidCachedSegment(segment, mediaId, start, end, duration),
          )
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
          await execFileAsync(
            "ffmpeg",
            [
              "-v",
              "error",
              "-ss",
              extractionStart.toFixed(3),
              "-i",
              mediaPath,
              "-t",
              Math.max(0.001, extractionEnd - extractionStart).toFixed(3),
              "-vn",
              "-acodec",
              "pcm_s16le",
              "-ar",
              "16000",
              "-ac",
              "1",
              "-y",
              chunkPath,
            ],
            { timeout: 1_800_000, signal: options.signal },
          );

          const outputBase = join(temporaryDirectory, `whisper-${index}`);
          await execFileAsync(
            this.binary,
            ["-m", this.model, "-f", chunkPath, "--output-json", "-of", outputBase],
            { timeout: 1_800_000, signal: options.signal },
          );

          const result = JSON.parse(await readFile(`${outputBase}.json`, "utf8")) as {
            transcription?: WhisperSegment[];
          };
          const segments = (result.transcription ?? [])
            .flatMap((segment, segmentIndex) => {
              const localStart = segmentStartSeconds(segment);
              const localEnd = segmentEndSeconds(segment);
              const text = normalizeText(segment.text ?? "");
              if (localStart === undefined || localEnd === undefined || text.length === 0) {
                return [];
              }
              return [
                {
                  id: `${mediaId}-chunk-${index}-segment-${segmentIndex}`,
                  mediaId,
                  startSeconds: extractionStart + localStart,
                  endSeconds: extractionStart + localEnd,
                  text,
                },
              ];
            })
            .filter((segment) => {
              const midpoint =
                segment.startSeconds + (segment.endSeconds - segment.startSeconds) / 2;
              return (
                midpoint >= start &&
                midpoint < end &&
                segment.endSeconds >= segment.startSeconds &&
                segment.endSeconds <= duration
              );
            });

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

      return [...allSegments].sort(
        (left, right) =>
          left.startSeconds - right.startSeconds ||
          left.endSeconds - right.endSeconds ||
          left.id.localeCompare(right.id),
      );
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  private async readMediaDuration(mediaPath: string, signal?: AbortSignal): Promise<number> {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "json", mediaPath],
      { timeout: 60_000, signal },
    );
    const result = JSON.parse(stdout) as { format?: { duration?: string } };
    return Number(result.format?.duration);
  }
}
