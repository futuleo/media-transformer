import type { SearchResult, Source } from "../../../shared/types/contracts";
import { formatSeconds } from "../../../shared/lib/format";

export type SearchTarget =
  | { kind: "job"; jobId: string; mediaId?: string; seconds?: number; label: string }
  | { kind: "source"; sourceId: string; label: string }
  | null;

export const RESULT_TYPE_LABEL: Record<SearchResult["entityType"], string> = {
  transcript: "Transcript",
  output: "Output",
  document: "Document",
};

/** Decides where a search hit opens: its job (with timestamp) or, failing that, its source. */
export function resolveSearchTarget(result: SearchResult, sources: Source[]): SearchTarget {
  if (result.jobId) {
    const seconds = typeof result.startSeconds === "number" ? result.startSeconds : undefined;
    const target: Extract<SearchTarget, { kind: "job" }> = {
      kind: "job",
      jobId: result.jobId,
      seconds,
      label: seconds === undefined ? "Open outcome" : `Open outcome at ${formatSeconds(seconds)}`,
    };
    if (result.mediaId) target.mediaId = result.mediaId;
    return target;
  }
  const sourceId =
    result.sourceId ?? sources.find((source) => source.mediaId === result.mediaId)?.id;
  if (sourceId) return { kind: "source", sourceId, label: "Show in Sources" };
  return null;
}
