import type { Media, MediaLimits } from "../../../shared/types/contracts";

export type PlayerKind = "audio" | "video" | null;

/** Only audio and video files can be seeked; captions and documents show timestamps as text. */
export function playerKind(media: Media | undefined): PlayerKind {
  const type = media?.contentType ?? "";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return null;
}

export function limitCopy(limits: MediaLimits): string {
  return `Retained original media is limited to ${formatGb(limits.limitGb)} GB in total for this workspace, across all uploads (${formatGb(limits.remainingGb)} GB remaining). Originals are cleaned up automatically after processing; transcripts, evidence, and outputs stay available.`;
}

export function formatGb(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

/** Decimal GB, matching the server's limit unit. */
export function exceedsRemaining(fileBytes: number, limits: MediaLimits): boolean {
  return fileBytes > limits.remainingGb * 1_000_000_000;
}
