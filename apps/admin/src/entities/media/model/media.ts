import type { Media } from "../../../shared/types/contracts";

export type PlayerKind = "audio" | "video" | null;

/** Only audio and video files can be seeked; captions and documents show timestamps as text. */
export function playerKind(media: Media | undefined): PlayerKind {
  const type = media?.contentType ?? "";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return null;
}
