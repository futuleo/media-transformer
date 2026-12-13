import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { TranscriptSegment, Transcriber, TranscriptionOptions } from "@media-transformer/core";

export type YouTubeErrorCode =
  | "INVALID_YOUTUBE_URL"
  | "RIGHTS_NOT_CONFIRMED"
  | "MISSING_YOUTUBE_CREDENTIALS"
  | "CAPTIONS_UNAVAILABLE"
  | "YOUTUBE_API_ERROR";

export class YouTubeSourceError extends Error {
  constructor(
    readonly code: YouTubeErrorCode,
    message: string,
    readonly status: number,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function parseYouTubeVideoId(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    let id: string | null = null;
    if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0] || null;
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else {
        const match = /^\/(embed|shorts|live)\/([^/?]+)/.exec(url.pathname);
        id = match?.[2] ?? null;
      }
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export interface YouTubeCaptionImport {
  videoId: string;
  title: string;
  durationSeconds?: number;
  vtt: string;
}

async function youtubeRequest(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ ok: boolean; status: number; text: string; json?: unknown }> {
  const response = await fetch(url, { headers });
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { ok: response.ok, status: response.status, text, json };
}

export async function importYouTubeCaptions(
  url: string,
  rightsConfirmed: boolean,
  apiKey = process.env.YOUTUBE_API_KEY,
  accessToken = process.env.YOUTUBE_ACCESS_TOKEN,
): Promise<YouTubeCaptionImport> {
  const videoId = parseYouTubeVideoId(url);
  if (!videoId) {
    throw new YouTubeSourceError("INVALID_YOUTUBE_URL", "Invalid YouTube URL", 400);
  }
  if (!rightsConfirmed) {
    throw new YouTubeSourceError(
      "RIGHTS_NOT_CONFIRMED",
      "You must confirm rights before importing",
      403,
    );
  }
  if (!apiKey?.trim() || !accessToken?.trim()) {
    throw new YouTubeSourceError(
      "MISSING_YOUTUBE_CREDENTIALS",
      "YOUTUBE_API_KEY and YOUTUBE_ACCESS_TOKEN are required",
      503,
    );
  }

  const metadataUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(apiKey)}`;
  const metadata = await youtubeRequest(metadataUrl);
  if (!metadata.ok) {
    throw new YouTubeSourceError(
      "YOUTUBE_API_ERROR",
      "YouTube Data API could not validate the video",
      metadata.status === 403 ? 502 : 502,
      true,
      { upstreamStatus: metadata.status },
    );
  }
  const metadataBody = metadata.json as {
    items?: Array<{
      snippet?: { title?: string };
      contentDetails?: { duration?: string };
    }>;
  };
  const item = metadataBody.items?.[0];
  if (!item) {
    throw new YouTubeSourceError("YOUTUBE_API_ERROR", "YouTube video is unavailable", 404, false);
  }

  const captionsUrl = `https://www.googleapis.com/youtube/v3/captions?part=id,snippet&videoId=${encodeURIComponent(videoId)}`;
  const captions = await youtubeRequest(captionsUrl, { Authorization: `Bearer ${accessToken}` });
  if (!captions.ok) {
    throw new YouTubeSourceError(
      "YOUTUBE_API_ERROR",
      "YouTube Captions API request failed",
      502,
      true,
      { upstreamStatus: captions.status },
    );
  }
  const captionBody = captions.json as {
    items?: Array<{ id?: string; snippet?: { language?: string; trackKind?: string } }>;
  };
  const caption =
    captionBody.items?.find((item) => item.snippet?.trackKind !== "ASR") ?? captionBody.items?.[0];
  if (!caption?.id) {
    throw new YouTubeSourceError(
      "CAPTIONS_UNAVAILABLE",
      "No authorized captions are available for this video",
      404,
    );
  }

  const downloadUrl = `https://www.googleapis.com/youtube/v3/captions/${encodeURIComponent(caption.id)}?tfmt=vtt`;
  const download = await youtubeRequest(downloadUrl, { Authorization: `Bearer ${accessToken}` });
  if (!download.ok) {
    if (download.status === 403) {
      throw new YouTubeSourceError(
        "RIGHTS_NOT_CONFIRMED",
        "Caption download is not authorized",
        403,
      );
    }
    throw new YouTubeSourceError(
      "YOUTUBE_API_ERROR",
      "YouTube could not download captions",
      502,
      true,
      { upstreamStatus: download.status },
    );
  }
  if (!download.text.includes("-->")) {
    throw new YouTubeSourceError(
      "CAPTIONS_UNAVAILABLE",
      "Downloaded captions were empty or invalid",
      404,
    );
  }

  return {
    videoId,
    title: item.snippet?.title?.trim() || `YouTube ${videoId}`,
    durationSeconds: parseIsoDuration(item.contentDetails?.duration),
    vtt: download.text,
  };
}

export function parseVttTimestamp(value: string): number | null {
  const match = /^(\d{1,2}:)?(\d{2}):(\d{2})\.(\d{3})$/.exec(value.trim());
  if (!match) return null;
  const hours = match[1] ? Number(match[1].replace(":", "")) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

export function parseVtt(vtt: string, mediaId: string): TranscriptSegment[] {
  const normalized = vtt.replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const timing = lines[timingIndex].split("-->").map((part) => part.trim().split(/\s+/)[0]);
    const startSeconds = parseVttTimestamp(timing[0] ?? "");
    const endSeconds = parseVttTimestamp(timing[1] ?? "");
    if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;
    const text = lines
      .slice(timingIndex + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!text) continue;
    segments.push({
      id: `${mediaId}-segment-${segments.length}`,
      mediaId,
      startSeconds,
      endSeconds,
      text,
    });
  }
  return segments;
}

export class CaptionVttTranscriber implements Transcriber {
  async transcribe(
    mediaPath: string,
    mediaId: string,
    _options: TranscriptionOptions = {},
  ): Promise<TranscriptSegment[]> {
    const vtt = await readFile(mediaPath, "utf8");
    return parseVtt(vtt, mediaId);
  }
}

export function sha256CaptionVtt(vtt: string): string {
  return createHash("sha256").update(vtt).digest("hex");
}

function parseIsoDuration(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value);
  if (!match) return undefined;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3]?.replace("S", "") ?? 0);
  return hours * 3600 + minutes * 60 + seconds;
}
