import type { TranscriptSegment } from "../../../shared/types/contracts";

/** The segment that contains `seconds`, or the closest preceding one. */
export function segmentAt(
  segments: TranscriptSegment[],
  seconds: number,
  mediaId?: string,
): TranscriptSegment | undefined {
  const sorted = segments
    .filter((segment) => !mediaId || segment.mediaId === mediaId)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const containing = sorted.find(
    (segment) => seconds >= segment.startSeconds && seconds < segment.endSeconds,
  );
  if (containing) return containing;
  let preceding: TranscriptSegment | undefined;
  for (const segment of sorted) {
    if (segment.startSeconds <= seconds) preceding = segment;
  }
  return preceding ?? sorted[0];
}

export interface SeekRequest {
  seconds: number;
  mediaId?: string;
  /** Changes on every request so repeating the same timestamp re-triggers. */
  nonce: number;
}
