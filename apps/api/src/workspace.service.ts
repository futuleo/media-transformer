import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { MediaCleanupError } from "@media-transformer/core";
import type { SearchResult, Source, Workspace } from "@media-transformer/core";
import type {
  CreateSourceDto,
  CreateWorkspaceDto,
  UpdateSourceDto,
  UpdateWorkspaceDto,
} from "./dto.js";
import type { CreateTextSourceDto } from "./dto.js";
import { StorageService } from "./storage.service.js";
import { extractPdfText } from "@media-transformer/adapters";

@Injectable()
export class WorkspaceService {
  private readonly logger = new Logger(WorkspaceService.name);

  constructor(private readonly storage: StorageService) {}

  /** The records are already deleted when a leftover file cannot be removed; log, don't fail. */
  private tolerateCleanup(action: () => boolean): boolean {
    try {
      return action();
    } catch (error) {
      if (!(error instanceof MediaCleanupError)) throw error;
      this.logger.warn(
        `Media ${error.mediaId} file was not removed (${error.fsCode ?? "unknown"})`,
      );
      return true;
    }
  }

  create(dto: CreateWorkspaceDto): Workspace {
    if (!dto.name?.trim()) throw new BadRequestException("Name is required");
    const now = new Date().toISOString();
    return this.storage.store.createWorkspace({
      id: randomUUID(),
      name: dto.name.trim(),
      description: dto.description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  update(id: string, dto: UpdateWorkspaceDto): Workspace {
    if (dto.name !== undefined && !dto.name.trim()) {
      throw new BadRequestException("Name cannot be blank");
    }
    if (dto.name === undefined && dto.description === undefined) return this.get(id);
    const updated = this.storage.store.updateWorkspace(id, dto);
    if (!updated) throw new NotFoundException("Workspace not found");
    return updated;
  }

  delete(id: string): void {
    if (!this.tolerateCleanup(() => this.storage.store.deleteWorkspace(id))) {
      throw new NotFoundException("Workspace not found");
    }
  }

  list(): Workspace[] {
    return this.storage.store.listWorkspaces();
  }

  get(id: string): Workspace {
    const workspace = this.storage.store.getWorkspace(id);
    if (!workspace) throw new NotFoundException("Workspace not found");
    return workspace;
  }

  search(id: string, query: string): SearchResult[] {
    this.get(id);
    return this.storage.store.search(query ?? "", id);
  }

  searchSources(id: string, query: string, sourceIds?: string[]): SearchResult[] {
    this.get(id);
    return this.storage.store.search(query ?? "", id, sourceIds);
  }

  getIndexingStatus(id: string) {
    this.get(id);
    return this.storage.store.getIndexingStatus(id);
  }

  getSourceStatus(workspaceId: string, sourceId: string): Source {
    this.get(workspaceId);
    const source = this.storage.store.getSource(sourceId);
    if (!source || source.workspaceId !== workspaceId) {
      throw new NotFoundException("Source not found");
    }
    return source;
  }

  createTextSource(id: string, dto: CreateTextSourceDto): Source {
    this.get(id);
    if (!dto.rightsConfirmed) {
      throw new BadRequestException("Rights confirmation is required");
    }
    if (!dto.text.trim()) throw new BadRequestException("Text is required");
    const now = new Date().toISOString();
    const source: Source = {
      id: randomUUID(),
      workspaceId: id,
      name: dto.name.trim(),
      sourceType: "text",
      status: "ready",
      createdAt: now,
      updatedAt: now,
    };
    this.storage.store.addDocumentImport(source, dto.text);
    return source;
  }

  async createPdfSource(
    id: string,
    file: Express.Multer.File | undefined,
    rightsConfirmed: boolean,
  ): Promise<Source> {
    this.get(id);
    if (!rightsConfirmed) {
      throw new BadRequestException("Rights confirmation is required");
    }
    if (!file) throw new BadRequestException("PDF file is required");
    if (file.mimetype !== "application/pdf" && !file.originalname.toLowerCase().endsWith(".pdf")) {
      throw new BadRequestException("Only PDF files are supported");
    }
    let extracted: Awaited<ReturnType<typeof extractPdfText>>;
    try {
      extracted = await extractPdfText(file.buffer);
    } catch {
      throw new BadRequestException("Unable to extract text from PDF");
    }
    if (!extracted.text.trim()) {
      throw new BadRequestException("PDF contains no extractable text");
    }
    const dataDir = resolve(process.env.MEDIA_TRANSFORMER_DATA_DIR ?? "data");
    const mediaDir = resolve(dataDir, "media");
    mkdirSync(mediaDir, { recursive: true });
    const now = new Date().toISOString();
    const mediaId = randomUUID();
    const sourceId = randomUUID();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = resolve(mediaDir, `${mediaId}-${safeName}`);
    writeFileSync(path, file.buffer);
    const media = {
      id: mediaId,
      workspaceId: id,
      sourceId,
      originalName: file.originalname,
      path,
      sha256: createHash("sha256").update(file.buffer).digest("hex"),
      contentType: "application/pdf",
      createdAt: now,
    };
    const source: Source = {
      id: sourceId,
      workspaceId: id,
      name: file.originalname,
      sourceType: "text",
      mediaId,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    };
    try {
      this.storage.store.addDocumentImport(source, extracted.text, {
        media,
        pages: extracted.pages,
      });
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
    return source;
  }

  createSource(id: string, dto: CreateSourceDto): Source {
    this.get(id);
    if (!dto.name?.trim()) throw new BadRequestException("Name is required");
    if (dto.mediaId) {
      const media = this.storage.store.getMedia(dto.mediaId);
      if (!media) {
        throw new NotFoundException("Media not found");
      }
      if (media.workspaceId && media.workspaceId !== id) {
        throw new BadRequestException("Media belongs to another workspace");
      }
    }
    const now = new Date().toISOString();
    return this.storage.store.createSource({
      id: randomUUID(),
      workspaceId: id,
      name: dto.name.trim(),
      sourceType: dto.sourceType ?? (dto.mediaId ? "media" : "text"),
      mediaId: dto.mediaId,
      externalUri: dto.externalUri?.trim() || undefined,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    });
  }

  updateSource(workspaceId: string, sourceId: string, dto: UpdateSourceDto): Source {
    this.get(workspaceId);
    const source = this.storage.store.getSource(sourceId);
    if (!source || source.workspaceId !== workspaceId) {
      throw new NotFoundException("Source not found");
    }
    if (dto.name !== undefined && !dto.name.trim()) {
      throw new BadRequestException("Name cannot be blank");
    }
    if (dto.name === undefined) return source;
    return this.storage.store.updateSource(sourceId, dto) ?? source;
  }

  deleteSource(workspaceId: string, sourceId: string): void {
    this.get(workspaceId);
    const source = this.storage.store.getSource(sourceId);
    if (!source || source.workspaceId !== workspaceId) {
      throw new NotFoundException("Source not found");
    }
    if (!this.tolerateCleanup(() => this.storage.store.deleteSource(sourceId))) {
      throw new NotFoundException("Source not found");
    }
  }

  listSources(id: string): Source[] {
    this.get(id);
    return this.storage.store.listSources(id);
  }
}
