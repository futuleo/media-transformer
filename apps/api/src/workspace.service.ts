import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { SearchResult, Source, Workspace } from "@media-transformer/core";
import type {
  CreateSourceDto,
  CreateWorkspaceDto,
  UpdateSourceDto,
  UpdateWorkspaceDto,
} from "./dto.js";
import { StorageService } from "./storage.service.js";

@Injectable()
export class WorkspaceService {
  constructor(private readonly storage: StorageService) {}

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
    const updated = this.storage.store.updateWorkspace(id, dto);
    if (!updated) throw new NotFoundException("Workspace not found");
    return updated;
  }

  delete(id: string): void {
    if (!this.storage.store.deleteWorkspace(id)) {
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
    return this.storage.store.updateSource(sourceId, dto) ?? source;
  }

  deleteSource(workspaceId: string, sourceId: string): void {
    this.get(workspaceId);
    const source = this.storage.store.getSource(sourceId);
    if (!source || source.workspaceId !== workspaceId) {
      throw new NotFoundException("Source not found");
    }
    if (!this.storage.store.deleteSource(sourceId)) {
      throw new NotFoundException("Source not found");
    }
  }

  listSources(id: string): Source[] {
    this.get(id);
    return this.storage.store.listSources(id);
  }
}
