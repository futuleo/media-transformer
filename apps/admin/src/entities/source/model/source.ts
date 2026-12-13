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

/** Jobs need stored media and a source that finished importing. */
export function isProcessable(source: Source): boolean {
  return Boolean(source.mediaId) && source.status === "ready";
}

export function processableReason(source: Source): string | null {
  if (!source.mediaId) return "This source has no stored media to process.";
  if (source.status === "processing") return "This source is still being prepared.";
  if (source.status === "failed") return "Import failed. Add the source again.";
  return null;
}
