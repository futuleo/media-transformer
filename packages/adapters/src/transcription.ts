import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import type { TranscriptSegment, Transcriber } from "@media-transformer/core";

const execFileAsync = promisify(execFile);

interface WhisperCppSegment {
  start: number;
  end: number;
  text: string;
}

export class WhisperCppTranscriber implements Transcriber {
  constructor(
    private readonly binary = process.env.WHISPER_CPP_BINARY ?? "whisper-cli",
    private readonly model = process.env.WHISPER_MODEL ?? "models/ggml-base.en.bin",
  ) {}

  async transcribe(
    mediaPath: string,
    mediaId: string,
    signal?: AbortSignal,
  ): Promise<TranscriptSegment[]> {
    const outputBase = `/tmp/media-transformer-${mediaId}-${Date.now()}`;
    const jsonPath = `${outputBase}.json`;
    try {
      await execFileAsync(this.binary, [
        "-m",
        this.model,
        "-f",
        mediaPath,
        "--output-json",
        "-of",
        outputBase,
      ], { timeout: 7_200_000, signal });
      const result = JSON.parse(await readFile(jsonPath, "utf8")) as {
        transcription?: WhisperCppSegment[];
      };
      return (result.transcription ?? []).map((segment, index) => ({
        id: `${mediaId}-segment-${index}`,
        mediaId,
        startSeconds: segment.start / 1000,
        endSeconds: segment.end / 1000,
        text: segment.text.trim(),
      }));
    } finally {
      await unlink(jsonPath).catch(() => undefined);
    }
  }
}
