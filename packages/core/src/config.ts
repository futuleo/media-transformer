/** 1 GB = 10^9 bytes (decimal). */
export const BYTES_PER_GB = 1_000_000_000;
export const DEFAULT_PENDING_MEDIA_LIMIT_GB = 100;
export const DEFAULT_MAX_BATCH_BYTES = DEFAULT_PENDING_MEDIA_LIMIT_GB * BYTES_PER_GB;

export interface MediaLimitsConfig {
  /** pendingBytes + incoming batch bytes must be <= this value. */
  maxBatchBytes: number;
  /** Optional per-file cap; undefined means no per-file limit. */
  maxFileBytes?: number;
}

export type UploadLimitCode = "UPLOAD_BATCH_TOO_LARGE" | "UPLOAD_FILE_TOO_LARGE";

export class UploadLimitError extends Error {
  constructor(
    readonly code: UploadLimitCode,
    message: string,
    readonly details: Record<string, number>,
  ) {
    super(message);
    this.name = "UploadLimitError";
  }
}

/** Unset/blank uses the default; any other invalid value throws (fail fast). */
function parseGigabytes(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  const bytes = Math.floor(parsed * BYTES_PER_GB);
  if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error(`${name} must be a finite positive number of GB`);
  }
  return bytes;
}

function parseBytes(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer number of bytes`);
  }
  return parsed;
}

export function resolveMediaLimits(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<MediaLimitsConfig> = {},
): MediaLimitsConfig {
  const maxBatchBytes =
    overrides.maxBatchBytes ??
    parseGigabytes(
      "MEDIA_TRANSFORMER_PENDING_MEDIA_LIMIT_GB",
      env.MEDIA_TRANSFORMER_PENDING_MEDIA_LIMIT_GB,
    ) ??
    DEFAULT_MAX_BATCH_BYTES;
  const maxFileBytes =
    overrides.maxFileBytes ??
    parseBytes("MEDIA_TRANSFORMER_MAX_FILE_BYTES", env.MEDIA_TRANSFORMER_MAX_FILE_BYTES);
  return { maxBatchBytes, maxFileBytes };
}

/** Throws before anything is written when the batch would exceed configured limits. */
export function assertUploadWithinLimits(
  incomingFileBytes: number[],
  pendingBytes: number,
  limits: MediaLimitsConfig,
): void {
  for (const size of incomingFileBytes) {
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid file size");
    if (limits.maxFileBytes !== undefined && size > limits.maxFileBytes) {
      throw new UploadLimitError("UPLOAD_FILE_TOO_LARGE", "File exceeds the per-file limit", {
        fileBytes: size,
        maxFileBytes: limits.maxFileBytes,
      });
    }
  }
  const batchBytes = incomingFileBytes.reduce((sum, size) => sum + size, 0);
  if (pendingBytes + batchBytes > limits.maxBatchBytes) {
    throw new UploadLimitError(
      "UPLOAD_BATCH_TOO_LARGE",
      "Upload batch plus retained pending sources exceeds the workspace limit",
      { batchBytes, pendingBytes, maxBatchBytes: limits.maxBatchBytes },
    );
  }
}
