import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { PDFParse } from "pdf-parse";
import type {
  ChunkDocument,
  ChunkSourceType,
  SourceAdapterError,
  SourceExtractionResult,
  SourceExtractor,
  TranscriptSegment,
  WorkspaceId,
  SourceId,
} from "@media-transformer/core";

export type SourceAdapterErrorCode =
  | "UNSUPPORTED_ENCODING"
  | "UNSUPPORTED_SOURCE_TYPE"
  | "PDF_EXTRACTION_FAILED"
  | "OCR_REQUIRED";

export class LocalSourceError extends Error implements SourceAdapterError {
  constructor(
    readonly code: SourceAdapterErrorCode,
    message: string,
    readonly status = 422,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function splitTextChunks(text: string, maxChars = 4000): Array<{ text: string; start: number }> {
  if (!text) return [];
  const chunks: Array<{ text: string; start: number }> = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + maxChars);
    if (end < text.length) {
      const whitespace = text.lastIndexOf(" ", end);
      if (whitespace > start + maxChars * 0.5) end = whitespace + 1;
    }
    const raw = text.slice(start, end);
    const leading = raw.length - raw.trimStart().length;
    const chunkText = raw.trim();
    if (chunkText) {
      chunks.push({ text: chunkText, start: start + leading });
    }
    if (end >= text.length) break;
    start = end;
  }
  return chunks;
}

export function createSourceExtractor(sourcePath: string): SourceExtractor {
  const extension = extname(sourcePath).toLowerCase();
  if ([".txt", ".md", ".csv", ".json"].includes(extension)) {
    return new TextFileSourceExtractor();
  }
  if (extension === ".pdf") return new PdfSourceExtractor();
  throw new LocalSourceError(
    "UNSUPPORTED_SOURCE_TYPE",
    `Unsupported source extension: ${extension || "(none)"}`,
    415,
    false,
    { extension },
  );
}

export class TextFileSourceExtractor implements SourceExtractor {
  readonly supportedExtensions = [".txt", ".md", ".csv", ".json"] as const;

  async extract(
    sourcePath: string,
    sourceId: SourceId,
    workspaceId: WorkspaceId,
  ): Promise<SourceExtractionResult> {
    const extension = extname(sourcePath).toLowerCase();
    if (!this.supportedExtensions.some((candidate) => candidate === extension)) {
      throw new LocalSourceError(
        "UNSUPPORTED_SOURCE_TYPE",
        `Unsupported text source extension: ${extension || "(none)"}`,
        415,
        false,
        { extension },
      );
    }

    const bytes = await readFile(sourcePath);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new LocalSourceError(
        "UNSUPPORTED_ENCODING",
        "Text source is not valid UTF-8",
        422,
        false,
        { extension },
      );
    }

    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const chunks = splitTextChunks(text).map(({ text: chunkText, start }) => ({
      sourceId,
      workspaceId,
      text: chunkText,
      sourceType: "text" as const,
      startOffset: start,
      endOffset: start + chunkText.length,
      sha256: sha256(chunkText),
    }));
    return { chunks, unavailable: [] };
  }
}

export class PdfSourceExtractor implements SourceExtractor {
  readonly supportedExtensions = [".pdf"] as const;

  async extract(
    sourcePath: string,
    sourceId: SourceId,
    workspaceId: WorkspaceId,
  ): Promise<SourceExtractionResult> {
    if (extname(sourcePath).toLowerCase() !== ".pdf") {
      throw new LocalSourceError(
        "UNSUPPORTED_SOURCE_TYPE",
        "Unsupported PDF source extension",
        415,
        false,
        { extension: extname(sourcePath).toLowerCase() },
      );
    }

    try {
      const bytes = await readFile(sourcePath);
      const parser = new PDFParse({ data: bytes, verbosity: 0 });
      const chunks: ChunkDocument[] = [];
      const unavailable: SourceExtractionResult["unavailable"] = [];
      let documentOffset = 0;
      try {
        const extracted = await parser.getText();
        for (const page of extracted.pages) {
          const pageText = page.text.replace(/[ \t]+\n/g, "\n").trim();
          if (!pageText) {
            const unavailableStart = documentOffset;
            unavailable.push({
              code: "OCR_REQUIRED",
              message: `Page ${page.num} contains no extractable text; OCR follow-up is required`,
              pageStart: page.num,
              pageEnd: page.num,
              startOffset: unavailableStart,
              endOffset: unavailableStart + 1,
              retryable: true,
            });
            documentOffset = unavailableStart + 1;
            continue;
          }

          const pageStartOffset = documentOffset;
          for (const { text, start } of splitTextChunks(pageText)) {
            chunks.push({
              sourceId,
              workspaceId,
              text,
              sourceType: "pdf",
              startOffset: pageStartOffset + start,
              endOffset: pageStartOffset + start + text.length,
              pageStart: page.num,
              pageEnd: page.num,
              sha256: sha256(text),
            });
          }
          documentOffset = pageStartOffset + pageText.length + 1;
        }
        return { chunks, unavailable };
      } finally {
        await parser.destroy();
      }
    } catch (error) {
      if (error instanceof LocalSourceError) throw error;
      throw new LocalSourceError(
        "PDF_EXTRACTION_FAILED",
        "Unable to extract text from PDF",
        422,
        true,
        { cause: error instanceof Error ? error.message : "unknown" },
      );
    }
  }
}

export function transcriptSegmentsToChunks(
  segments: readonly TranscriptSegment[],
  sourceId: SourceId,
  workspaceId: WorkspaceId,
  sourceType: Extract<ChunkSourceType, "youtube" | "audio" | "video">,
): ChunkDocument[] {
  const chunks: ChunkDocument[] = [];
  let offset = 0;
  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) continue;
    const prefix = chunks.length === 0 ? "" : "\n";
    const startOffset = offset + prefix.length;
    offset = startOffset + text.length;
    chunks.push({
      sourceId,
      workspaceId,
      text,
      sourceType,
      startOffset,
      endOffset: offset,
      startTimestampSeconds: segment.startSeconds,
      endTimestampSeconds: segment.endSeconds,
      sha256: sha256(text),
    });
  }
  return chunks;
}
