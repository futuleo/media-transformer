import { Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { SearchResult, Source, Workspace } from "@media-transformer/core";
import type { CreateSourceDto, CreateWorkspaceDto } from "./dto.js";
import { StorageService } from "./storage.service.js";
import { MediaService } from "./media.service.js";

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly storage: StorageService,
    private readonly media: MediaService,
  ) {
    this.storage.store.ensureDefaultWorkspace();
  }

  list(): Workspace[] {
    return this.storage.store.listWorkspaces();
  }

  create(dto: CreateWorkspaceDto): Workspace {
    const now = new Date().toISOString();
    const workspace: Workspace = {
      id: randomUUID(),
      name: dto.name.trim(),
      description: dto.description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    this.storage.store.addWorkspace(workspace);
    return workspace;
  }

  listSources(workspaceId?: string): Source[] {
    if (workspaceId && !this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }
    return this.storage.store.listSources(workspaceId);
  }

  createSource(workspaceId: string, dto: CreateSourceDto): Source {
    if (!this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }
    const media = this.media.get(dto.mediaId);
    if (!media) throw new NotFoundException("Media not found");
    const now = new Date().toISOString();
    const source: Source = {
      id: randomUUID(),
      workspaceId,
      mediaId: media.id,
      name: dto.name?.trim() || media.originalName,
      kind: "media",
      tags: Array.isArray(dto.tags)
        ? dto.tags.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean)
        : [],
      createdAt: now,
      updatedAt: now,
    };
    this.storage.store.addSource(source);
    return source;
  }

  search(query: string, workspaceId?: string): SearchResult[] {
    if (workspaceId && !this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }
    return this.storage.store.search(query, workspaceId);
  }
}
