import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { HttpException } from "@nestjs/common";
import {
  UploadLimitError,
  assertUploadWithinLimits,
  type MediaLimitsConfig,
} from "@media-transformer/core";
import type { Request } from "express";
import type { StorageEngine } from "multer";

export const INCOMING_PREFIX = ".incoming-";
// Multipart framing overhead allowed when rejecting early from Content-Length.
const FRAMING_SLACK_BYTES = 1024 * 1024;

export type UploadedMedia = Express.Multer.File & { sha256: string };

interface GateConfig {
  limits: MediaLimitsConfig;
  pendingBytes(workspaceId: string): number;
  defaultWorkspaceId(): string;
  mediaDir: string;
}

let config: GateConfig | undefined;
const reservedByWorkspace = new Map<string, number>();

export function configureUploadGate(next: GateConfig): void {
  config = next;
}

export function toUploadHttpError(error: UploadLimitError): HttpException {
  return new HttpException(
    { code: error.code, message: error.message, details: error.details },
    413,
  );
}

export function workspaceOf(req: Request): string {
  const query = req.query?.workspaceId;
  const body = (req.body as { workspaceId?: unknown } | undefined)?.workspaceId;
  const candidate = typeof query === "string" ? query : typeof body === "string" ? body : "";
  return candidate || config!.defaultWorkspaceId();
}

/** Bytes held by in-flight uploads of one request; released when the response ends. */
class Reservation {
  private held = 0;
  constructor(private readonly workspaceId: string) {}

  grow(bytes: number): void {
    const reserved = reservedByWorkspace.get(this.workspaceId) ?? 0;
    assertUploadWithinLimits(
      [bytes],
      config!.pendingBytes(this.workspaceId) + reserved,
      config!.limits,
    );
    reservedByWorkspace.set(this.workspaceId, reserved + bytes);
    this.held += bytes;
  }

  release(): void {
    const reserved = reservedByWorkspace.get(this.workspaceId) ?? 0;
    reservedByWorkspace.set(this.workspaceId, Math.max(0, reserved - this.held));
    this.held = 0;
  }
}

function reservationFor(req: Request, workspaceId: string): Reservation {
  const holder = req as Request & { uploadReservation?: Reservation };
  if (!holder.uploadReservation) {
    const reservation = new Reservation(workspaceId);
    holder.uploadReservation = reservation;
    const res = (req as Request & { res?: NodeJS.EventEmitter }).res;
    res?.once("close", () => reservation.release());
  }
  return holder.uploadReservation;
}

function safeUnlink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already removed.
  }
}

// Streams uploads to a temp file in data/media with a running hash; nothing is buffered in memory.
export class MediaDiskStorage implements StorageEngine {
  _handleFile(
    req: Request,
    file: Express.Multer.File,
    cb: (error?: unknown, info?: Partial<UploadedMedia>) => void,
  ): void {
    const gate = config!;
    const workspaceId = workspaceOf(req);
    const reservation = reservationFor(req, workspaceId);

    const contentLength = Number(req.headers["content-length"]);
    if (Number.isFinite(contentLength) && contentLength > FRAMING_SLACK_BYTES) {
      try {
        assertUploadWithinLimits(
          [contentLength - FRAMING_SLACK_BYTES],
          gate.pendingBytes(workspaceId) + (reservedByWorkspace.get(workspaceId) ?? 0),
          gate.limits,
        );
      } catch (error) {
        file.stream.resume();
        cb(error instanceof UploadLimitError ? toUploadHttpError(error) : error);
        return;
      }
    }

    mkdirSync(gate.mediaDir, { recursive: true });
    const path = resolve(gate.mediaDir, `${INCOMING_PREFIX}${randomUUID()}`);
    const hash = createHash("sha256");
    const out = createWriteStream(path);
    let size = 0;
    let failed = false;
    const fail = (error: unknown) => {
      if (failed) return;
      failed = true;
      file.stream.unpipe(out);
      file.stream.resume();
      out.destroy();
      safeUnlink(path);
      cb(error instanceof UploadLimitError ? toUploadHttpError(error) : error);
    };
    file.stream.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      try {
        if (gate.limits.maxFileBytes !== undefined && size > gate.limits.maxFileBytes) {
          throw new UploadLimitError("UPLOAD_FILE_TOO_LARGE", "File exceeds the per-file limit", {
            fileBytes: size,
            maxFileBytes: gate.limits.maxFileBytes,
          });
        }
        reservation.grow(chunk.length);
        hash.update(chunk);
      } catch (error) {
        fail(error);
      }
    });
    file.stream.on("error", fail);
    file.stream.on("close", () => {
      if (!failed && (file.stream as { truncated?: boolean }).truncated)
        fail(new Error("Upload truncated"));
    });
    out.on("error", fail);
    out.on("finish", () => {
      if (!failed) cb(null, { path, size, sha256: hash.digest("hex") });
    });
    file.stream.pipe(out);
  }

  _removeFile(_req: Request, file: Express.Multer.File, cb: (error: Error | null) => void): void {
    safeUnlink(file.path);
    cb(null);
  }
}
