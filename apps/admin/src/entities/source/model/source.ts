import type { Source } from "../../../shared/types/contracts";

export function sourceTypeLabel(source: Source): string {
  if (source.sourceType === "url") return "YouTube captions";
  if (source.sourceType === "text") return "Document";
  return "Media file";
}

export const SOURCE_STATUS_LABEL: Record<Source["status"], string> = {
  ready: "Ready",
  processing: "Processing",
  failed: "Failed",
};

export type SourceState = "retained" | "processing" | "cleaned_up" | "unavailable";

export const SOURCE_STATE_LABEL: Record<SourceState, string> = {
  retained: "Original retained",
  processing: "Processing original",
  cleaned_up: "Original cleaned up",
  unavailable: "Original unavailable",
};

/** Only sources backed by stored media have an original to retain or clean up. */
export function sourceState(
  source: Source,
  activeSourceIds?: ReadonlySet<string>,
): SourceState | null {
  if (!source.mediaId) return null;
  if (source.mediaFileStatus === "deleted") return "cleaned_up";
  if (source.status === "failed") return "unavailable";
  if (source.status === "processing" || activeSourceIds?.has(source.id)) return "processing";
  return "retained";
}

export const CLEANED_UP_NOTICE =
  "The original media was removed by automatic cleanup after processing. Playback and re-download are unavailable, but the transcript, evidence, and outputs remain available.";

/** Outcomes need stored media and a source that finished importing. */
export function isProcessable(source: Source): boolean {
  return (
    Boolean(source.mediaId) && source.status === "ready" && source.mediaFileStatus !== "deleted"
  );
}

export function processableReason(source: Source): string | null {
  if (!source.mediaId) return "This source has no stored media to process.";
  if (source.status === "processing") return "This source is still being prepared.";
  if (source.mediaFileStatus === "deleted")
    return "Original media was cleaned up. Add the source again to run a new outcome.";
  if (source.status === "failed") return "Import failed. Add the source again.";
  return null;
}
