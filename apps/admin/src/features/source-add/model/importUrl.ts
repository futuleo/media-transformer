import { ApiError } from "../../../shared/api/mediaApi";

const YOUTUBE_HOST = /(^|\.)youtube\.com$|^youtu\.be$/;

/** Returns a next-action message for an invalid YouTube URL, or null when it looks importable. */
export function validateYouTubeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Enter a YouTube URL.";
  try {
    const url = new URL(trimmed);
    if (!/^https?:$/.test(url.protocol) || !YOUTUBE_HOST.test(url.hostname.toLowerCase())) {
      return "Enter a youtube.com or youtu.be link, for example https://youtube.com/watch?v=…";
    }
    return null;
  } catch {
    return "Enter a full link that starts with https://.";
  }
}

/** Maps API failures to a plain explanation plus the user's next action. */
export function describeImportError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "CAPTIONS_UNAVAILABLE":
        return "This video has no usable captions. Try another URL or upload the media file instead.";
      case "MISSING_YOUTUBE_CREDENTIALS":
        return "YouTube import is not configured on the server. Ask an administrator to add the YouTube API credentials, or upload a file instead.";
      case "INVALID_YOUTUBE_URL":
        return "That link is not a valid YouTube video URL. Check it and try again.";
      case "RIGHTS_NOT_CONFIRMED":
        return "Confirm that you have the rights to process this content, then import again.";
      case "UPLOAD_BATCH_TOO_LARGE":
        return "This upload would exceed the workspace limit for retained original media. Wait for processing and cleanup to free space, or upload fewer files.";
      case "UPLOAD_FILE_TOO_LARGE":
        return "This file is larger than the server allows for a single upload.";
      case "YOUTUBE_API_ERROR":
        return "YouTube did not respond. Wait a moment and try again.";
    }
    return error.message;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export const UPLOAD_ACCEPT =
  "audio/*,video/*,.txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json";

export const PDF_ACCEPT = "application/pdf,.pdf";
