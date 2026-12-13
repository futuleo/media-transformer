import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Evidence,
  ChunkSearchResult,
  ChunkSummary,
  DocumentOverview,
  IngestStage,
  Job,
  Media,
  NormalizedDocument,
  NormalizedChunk,
  OutputArtifact,
  OutputFormat,
  SearchResult,
  SectionSummary,
  Source,
  SourceCollection,
  ChunkDocument,
  SourceTag,
  SourceExtractionResult,
  TranscriptSegment,
  TranscriptionChunk,
  Workspace,
} from "./types.js";
import { CORE_MIGRATIONS } from "./migrations.js";

export class MediaCleanupError extends Error {
  readonly code = "MEDIA_CLEANUP_FAILED";
  constructor(
    readonly mediaId: string,
    readonly fsCode?: string,
  ) {
    super("Original media file could not be removed");
    this.name = "MediaCleanupError";
  }
}

export class ResourceInUseError extends Error {
  readonly code = "RESOURCE_IN_USE";
  constructor(message = "A queued or running job is still using this resource") {
    super(message);
    this.name = "ResourceInUseError";
  }
}

export type MediaReleaseResult =
  | { released: true; deletedAt: string }
  | {
      released: false;
      reason:
        | "media_not_found"
        | "already_deleted"
        | "no_completed_job"
        | "job_active"
        | "job_retryable"
        | "chunks_pending";
    };

export class SQLiteStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.initialize();
  }

  close(): void {
    this.db.close();
  }

  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        original_name TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        duration_seconds REAL,
        content_type TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        status TEXT NOT NULL,
        goal TEXT NOT NULL,
        output_format TEXT NOT NULL,
        provider TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        error TEXT,
        stages TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(media_id) REFERENCES media(id)
      );
      CREATE TABLE IF NOT EXISTS transcript_segments (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        start_seconds REAL NOT NULL,
        end_seconds REAL NOT NULL,
        text TEXT NOT NULL,
        speaker TEXT,
        FOREIGN KEY(media_id) REFERENCES media(id)
      );
      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        start_seconds REAL NOT NULL,
        end_seconds REAL NOT NULL,
        excerpt TEXT NOT NULL,
        confidence REAL NOT NULL,
        FOREIGN KEY(media_id) REFERENCES media(id)
      );
      CREATE TABLE IF NOT EXISTS transcription_chunks (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        start_seconds REAL NOT NULL,
        end_seconds REAL NOT NULL,
        status TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        output_hash TEXT,
        provider TEXT NOT NULL,
        model_version TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        segments_json TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        retryable INTEGER NOT NULL DEFAULT 1,
        UNIQUE(media_id, chunk_index),
        FOREIGN KEY(media_id) REFERENCES media(id)
      );
      CREATE TABLE IF NOT EXISTS source_chunks (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        text TEXT NOT NULL,
        start_offset INTEGER NOT NULL,
        end_offset INTEGER NOT NULL,
        page_start INTEGER,
        page_end INTEGER,
        sha256 TEXT NOT NULL,
        FOREIGN KEY(source_id) REFERENCES sources(id),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
      );
      CREATE TABLE IF NOT EXISTS output_artifacts (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        format TEXT NOT NULL,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(job_id) REFERENCES jobs(id)
      );
    `);
    this.ensureColumn("transcript_segments", "job_id", "TEXT");
    this.ensureColumn("evidence", "job_id", "TEXT");
    this.runMigrations();
    this.backfillLegacyWorkspaceData();
  }

  private backfillLegacyWorkspaceData(): void {
    const legacyMediaCount = (
      this.db.prepare("SELECT COUNT(*) AS count FROM media WHERE workspace_id IS NULL").get() as {
        count: number;
      }
    ).count;
    const legacyJobCount = (
      this.db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE workspace_id IS NULL").get() as {
        count: number;
      }
    ).count;
    if (legacyMediaCount === 0 && legacyJobCount === 0) return;

    let workspace = this.db
      .prepare("SELECT id FROM workspaces ORDER BY created_at LIMIT 1")
      .get() as { id: string } | undefined;
    if (!workspace) {
      const now = new Date().toISOString();
      const defaultWorkspace: Workspace = {
        id: "workspace-default",
        name: "Personal Workspace",
        description: "Default workspace for local media",
        createdAt: now,
        updatedAt: now,
      };
      this.createWorkspace(defaultWorkspace);
      workspace = { id: defaultWorkspace.id };
    }

    const transaction = this.db.transaction(() => {
      const mediaRows = this.db
        .prepare("SELECT id, original_name, created_at FROM media WHERE workspace_id IS NULL")
        .all() as Array<{ id: string; original_name: string; created_at: string }>;
      const insertSource = this.db.prepare(`
        INSERT OR IGNORE INTO sources (
          id, workspace_id, name, source_type, media_id, external_uri,
          status, created_at, updated_at
        )
        VALUES (?, ?, ?, 'media', ?, NULL, 'ready', ?, ?)
      `);
      for (const media of mediaRows) {
        const sourceId = `source-${media.id}`;
        insertSource.run(
          sourceId,
          workspace.id,
          media.original_name,
          media.id,
          media.created_at,
          media.created_at,
        );
        this.db
          .prepare(
            `
          UPDATE media SET workspace_id = ?, source_id = ? WHERE id = ?
        `,
          )
          .run(workspace.id, sourceId, media.id);
      }
      this.db
        .prepare(
          `
        UPDATE jobs
        SET workspace_id = ?
        WHERE workspace_id IS NULL
      `,
        )
        .run(workspace.id);
      this.db
        .prepare(
          `
        UPDATE jobs
        SET source_id = COALESCE(
          source_id,
          (SELECT source_id FROM media WHERE media.id = jobs.media_id)
        )
        WHERE source_id IS NULL
      `,
        )
        .run();
    });
    transaction();
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    for (const migration of CORE_MIGRATIONS) {
      const applied = this.db
        .prepare("SELECT 1 FROM schema_migrations WHERE version = ?")
        .get(migration.version);
      if (applied) continue;

      const migrate = this.db.transaction(() => {
        if (migration.version === 8) {
          this.ensureColumn("media", "size_bytes", "INTEGER");
          this.ensureColumn("media", "file_status", "TEXT NOT NULL DEFAULT 'available'");
          this.ensureColumn("media", "file_deleted_at", "TEXT");
          this.ensureColumn("sources", "media_file_status", "TEXT NOT NULL DEFAULT 'available'");
          this.ensureColumn("sources", "media_file_deleted_at", "TEXT");
          this.backfillMediaSizes();
        }
        if (migration.version === 4) {
          this.ensureColumn("media", "workspace_id", "TEXT");
          this.ensureColumn("media", "source_id", "TEXT");
          this.ensureColumn("jobs", "workspace_id", "TEXT");
          this.ensureColumn("jobs", "source_id", "TEXT");
        }
        this.db.exec(migration.sql);
        this.db
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, new Date().toISOString());
      });
      migrate();
    }
    this.ensureSearchTriggers();
  }

  /** Records the on-disk size of retained media created before size tracking existed. */
  private backfillMediaSizes(): void {
    const rows = this.db
      .prepare("SELECT id, path FROM media WHERE size_bytes IS NULL")
      .all() as Array<{
      id: string;
      path: string;
    }>;
    const update = this.db.prepare("UPDATE media SET size_bytes = ? WHERE id = ?");
    for (const row of rows) {
      let size = 0;
      try {
        size = statSync(row.path).size;
      } catch {
        // Missing legacy files hold no pending bytes.
      }
      update.run(size, row.id);
    }
  }

  /** Runs several store operations atomically; nested store transactions join it. */
  runInTransaction<T>(work: () => T): T {
    return this.db.transaction(work)();
  }

  private ensureColumn(table: string, column: string, type: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  private ensureSearchTriggers(): void {
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS content_search_transcript_insert
      AFTER INSERT ON transcript_segments BEGIN
        INSERT INTO content_search (
          entity_type, entity_id, workspace_id, source_id, media_id, job_id,
          start_seconds, end_seconds, content
        )
        SELECT 'transcript', NEW.id,
          COALESCE(j.workspace_id, m.workspace_id),
          COALESCE(j.source_id, m.source_id),
          NEW.media_id, NEW.job_id,
          NEW.start_seconds, NEW.end_seconds, NEW.text
        FROM media m
        LEFT JOIN jobs j ON j.id = NEW.job_id
        WHERE m.id = NEW.media_id;
      END;
      CREATE TRIGGER IF NOT EXISTS content_search_transcript_delete
      AFTER DELETE ON transcript_segments BEGIN
        DELETE FROM content_search
        WHERE entity_type = 'transcript' AND entity_id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS content_search_output_insert
      AFTER INSERT ON output_artifacts BEGIN
        INSERT INTO content_search (
          entity_type, entity_id, workspace_id, source_id, media_id, job_id,
          start_seconds, end_seconds, content
        )
        SELECT 'output', NEW.id,
          j.workspace_id, j.source_id, j.media_id, NEW.job_id,
          NULL, NULL, NEW.content_json
        FROM jobs j WHERE j.id = NEW.job_id;
      END;
      CREATE TRIGGER IF NOT EXISTS content_search_output_delete
      AFTER DELETE ON output_artifacts BEGIN
        DELETE FROM content_search
        WHERE entity_type = 'output' AND entity_id = OLD.id;
      END;
      DELETE FROM content_search WHERE entity_type = 'transcript';
      INSERT INTO content_search (
        entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content
      )
      SELECT 'transcript', ts.id,
        COALESCE(j.workspace_id, m.workspace_id),
        COALESCE(j.source_id, m.source_id),
        ts.media_id, ts.job_id, ts.start_seconds, ts.end_seconds, ts.text
      FROM transcript_segments ts
      JOIN media m ON m.id = ts.media_id
      LEFT JOIN jobs j ON j.id = ts.job_id;
      DELETE FROM content_search WHERE entity_type = 'output';
      INSERT INTO content_search (
        entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content
      )
      SELECT 'output', oa.id, j.workspace_id, j.source_id, j.media_id, oa.job_id,
        NULL, NULL, oa.content_json
      FROM output_artifacts oa
      JOIN jobs j ON j.id = oa.job_id;

      DELETE FROM chunk_search;
      INSERT INTO chunk_search (
        content, workspace_id, source_id, document_id, chunk_id
      )
      SELECT content, workspace_id, source_id, document_id, id
      FROM normalized_chunks;

      CREATE TRIGGER IF NOT EXISTS chunk_search_insert
      AFTER INSERT ON normalized_chunks BEGIN
        INSERT INTO chunk_search (
          content, workspace_id, source_id, document_id, chunk_id
        ) VALUES (
          NEW.content, NEW.workspace_id, NEW.source_id, NEW.document_id, NEW.id
        );
      END;
      CREATE TRIGGER IF NOT EXISTS chunk_search_delete
      AFTER DELETE ON normalized_chunks BEGIN
        DELETE FROM chunk_search WHERE chunk_id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS chunk_search_update
      AFTER UPDATE ON normalized_chunks BEGIN
        DELETE FROM chunk_search WHERE chunk_id = OLD.id;
        INSERT INTO chunk_search (
          content, workspace_id, source_id, document_id, chunk_id
        ) VALUES (
          NEW.content, NEW.workspace_id, NEW.source_id, NEW.document_id, NEW.id
        );
      END;
    `);
  }

  addMedia(media: Media): void {
    this.db
      .prepare(
        `
      INSERT INTO media (
        id, workspace_id, source_id, original_name, path, sha256,
        duration_seconds, content_type, size_bytes, created_at
      )
      VALUES (
        @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
        @durationSeconds, @contentType, @sizeBytes, @createdAt
      )
    `,
      )
      .run({
        sizeBytes: media.sizeBytes ?? null,
        id: media.id,
        workspaceId: media.workspaceId ?? null,
        sourceId: media.sourceId ?? null,
        originalName: media.originalName,
        path: media.path,
        sha256: media.sha256,
        durationSeconds: media.durationSeconds ?? null,
        contentType: media.contentType ?? null,
        createdAt: media.createdAt,
      });
  }

  addUrlImport(media: Media, source: Source, segments: TranscriptSegment[]): void {
    const transaction = this.db.transaction(() => {
      this.db
        .prepare(
          `
        INSERT INTO media (
          id, workspace_id, source_id, original_name, path, sha256,
          duration_seconds, content_type, size_bytes, created_at
        )
        VALUES (
          @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
          @durationSeconds, @contentType, @sizeBytes, @createdAt
        )
      `,
        )
        .run({
          sizeBytes: media.sizeBytes ?? null,
          id: media.id,
          workspaceId: media.workspaceId ?? null,
          sourceId: source.id,
          originalName: media.originalName,
          path: media.path,
          sha256: media.sha256,
          durationSeconds: media.durationSeconds ?? null,
          contentType: media.contentType ?? null,
          createdAt: media.createdAt,
        });
      this.db
        .prepare(
          `
        INSERT INTO sources (
          id, workspace_id, name, source_type, media_id, external_uri,
          status, created_at, updated_at
        )
        VALUES (
          @id, @workspaceId, @name, @sourceType, @mediaId, @externalUri,
          @status, @createdAt, @updatedAt
        )
      `,
        )
        .run({
          id: source.id,
          workspaceId: source.workspaceId,
          name: source.name,
          sourceType: source.sourceType,
          mediaId: media.id,
          externalUri: source.externalUri ?? null,
          status: source.status,
          createdAt: source.createdAt,
          updatedAt: source.updatedAt,
        });
      const insertSegment = this.db.prepare(`
        INSERT INTO transcript_segments
        (id, media_id, job_id, start_seconds, end_seconds, text, speaker)
        VALUES (?, ?, NULL, ?, ?, ?, NULL)
      `);
      for (const segment of segments) {
        insertSegment.run(
          segment.id,
          segment.mediaId,
          segment.startSeconds,
          segment.endSeconds,
          segment.text,
        );
      }
    });
    transaction();
  }

  addDocumentImport(
    sourceOrMedia: Source | Media,
    textOrSource: string | Source,
    optionsOrExtraction:
      | { media?: Media; pages?: Array<{ pageNumber: number; text: string }> }
      | SourceExtractionResult = {},
  ): void {
    const transaction = this.db.transaction(() => {
      let source: Source;
      let media: Media | undefined;
      let chunks: ChunkDocument[] = [];

      if (typeof textOrSource === "string") {
        source = sourceOrMedia as Source;
        const options = optionsOrExtraction as {
          media?: Media;
          pages?: Array<{ pageNumber: number; text: string }>;
        };
        media = options.media;
        const text = textOrSource;
        const pageGroups = options.pages?.length
          ? options.pages
          : [{ pageNumber: undefined, text }];
        let globalOffset = 0;
        for (const page of pageGroups) {
          const pageText = page.text ?? "";
          const pageStart = globalOffset;
          for (let offset = 0; offset < pageText.length; offset += 1000) {
            const chunkText = pageText.slice(offset, offset + 1000);
            if (!chunkText) continue;
            const charStart = pageStart + offset;
            chunks.push({
              sourceId: source.id,
              workspaceId: source.workspaceId,
              text: chunkText,
              sourceType: "text",
              startOffset: charStart,
              endOffset: charStart + chunkText.length,
              pageStart: page.pageNumber,
              pageEnd: page.pageNumber,
              sha256: createHash("sha256").update(chunkText).digest("hex"),
            });
          }
          globalOffset += pageText.length;
        }
      } else {
        media = sourceOrMedia as Media;
        source = textOrSource;
        chunks = (optionsOrExtraction as SourceExtractionResult).chunks ?? [];
      }

      if (media) {
        this.db
          .prepare(
            `
          INSERT INTO media (
            id, workspace_id, source_id, original_name, path, sha256,
            duration_seconds, content_type, size_bytes, created_at
          )
          VALUES (
            @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
            @durationSeconds, @contentType, @sizeBytes, @createdAt
          )
        `,
          )
          .run({
            sizeBytes: media.sizeBytes ?? null,
            id: media.id,
            workspaceId: media.workspaceId ?? null,
            sourceId: source.id,
            originalName: media.originalName,
            path: media.path,
            sha256: media.sha256,
            durationSeconds: media.durationSeconds ?? null,
            contentType: media.contentType ?? null,
            createdAt: media.createdAt,
          });
      }
      this.db
        .prepare(
          `
        INSERT INTO sources (
          id, workspace_id, name, source_type, media_id, external_uri,
          status, created_at, updated_at
        )
        VALUES (
          @id, @workspaceId, @name, @sourceType, @mediaId, @externalUri,
          @status, @createdAt, @updatedAt
        )
      `,
        )
        .run({
          id: source.id,
          workspaceId: source.workspaceId,
          name: source.name,
          sourceType: source.sourceType,
          mediaId: media?.id ?? source.mediaId ?? null,
          externalUri: source.externalUri ?? null,
          status: source.status,
          createdAt: source.createdAt,
          updatedAt: source.updatedAt,
        });
      const insertChunk = this.db.prepare(`
        INSERT INTO source_chunks (
          id, source_id, workspace_id, source_type, text,
          start_offset, end_offset, page_start, page_end, sha256
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const chunk of chunks) {
        insertChunk.run(
          randomUUID(),
          chunk.sourceId,
          chunk.workspaceId,
          chunk.sourceType,
          chunk.text,
          chunk.startOffset,
          chunk.endOffset,
          chunk.pageStart ?? null,
          chunk.pageEnd ?? null,
          chunk.sha256,
        );
      }

      const insertDocumentChunk = this.db.prepare(`
        INSERT INTO document_chunks (
          id, workspace_id, source_id, media_id, page_number,
          char_start, char_end, text, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const chunk of chunks) {
        const id = randomUUID();
        insertDocumentChunk.run(
          id,
          source.workspaceId,
          source.id,
          media?.id ?? source.mediaId ?? null,
          chunk.pageStart ?? null,
          chunk.startOffset,
          chunk.endOffset,
          chunk.text,
          source.createdAt,
        );
      }
      this.reindexDocumentSource(source.id);
    });
    transaction();
  }

  listSourceChunks(sourceId: string): ChunkDocument[] {
    const rows = this.db
      .prepare("SELECT * FROM source_chunks WHERE source_id = ? ORDER BY start_offset")
      .all(sourceId) as Array<any>;
    return rows.map((row) => ({
      sourceId: row.source_id,
      workspaceId: row.workspace_id,
      text: row.text,
      sourceType: row.source_type,
      startOffset: row.start_offset,
      endOffset: row.end_offset,
      pageStart: row.page_start ?? undefined,
      pageEnd: row.page_end ?? undefined,
      sha256: row.sha256,
    }));
  }
  listMedia(): Media[] {
    const rows = this.db
      .prepare("SELECT * FROM media ORDER BY created_at DESC")
      .all() as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      originalName: row.original_name,
      path: row.path,
      sha256: row.sha256,
      durationSeconds: row.duration_seconds ?? undefined,
      contentType: row.content_type ?? undefined,
      sizeBytes: row.size_bytes ?? undefined,
      fileStatus: row.file_status ?? "available",
      fileDeletedAt: row.file_deleted_at ?? undefined,
      createdAt: row.created_at,
    }));
  }

  getMedia(id: string): Media | undefined {
    const row = this.db.prepare("SELECT * FROM media WHERE id = ?").get(id) as any;
    if (!row) return undefined;
    return {
      id: row.id,
      workspaceId: row.workspace_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      originalName: row.original_name,
      path: row.path,
      sha256: row.sha256,
      durationSeconds: row.duration_seconds ?? undefined,
      contentType: row.content_type ?? undefined,
      sizeBytes: row.size_bytes ?? undefined,
      fileStatus: row.file_status ?? "available",
      fileDeletedAt: row.file_deleted_at ?? undefined,
      createdAt: row.created_at,
    };
  }

  /** Bytes of source files still retained on disk for a workspace. */
  pendingMediaBytes(workspaceId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS total FROM media
         WHERE workspace_id = ? AND file_status = 'available'`,
      )
      .get(workspaceId) as { total: number };
    return row.total;
  }

  /**
   * Deletes the original media file after a successful job. The DB update and file
   * removal share one transaction; the file is kept while any job for the media is
   * queued/running, a newer job failed/was cancelled, or chunk stages are unfinished.
   */
  releaseMediaSource(
    mediaId: string,
    removeFile: (path: string) => void,
    options: { force?: boolean } = {},
  ): MediaReleaseResult {
    const release = this.db.transaction((): MediaReleaseResult => {
      const media = this.getMedia(mediaId);
      if (!media) return { released: false, reason: "media_not_found" };
      if (media.fileStatus === "deleted") return { released: false, reason: "already_deleted" };
      const jobs = this.db
        .prepare(
          `SELECT status, created_at FROM jobs WHERE media_id = @mediaId
           OR id IN (SELECT js.job_id FROM job_sources js JOIN sources s ON s.id = js.source_id
                     WHERE s.media_id = @mediaId)`,
        )
        .all({ mediaId }) as Array<{ status: string; created_at: string }>;
      if (jobs.some((job) => job.status === "queued" || job.status === "running")) {
        return { released: false, reason: "job_active" };
      }
      if (!options.force) {
        const lastCompleted = jobs
          .filter((job) => job.status === "completed")
          .map((job) => job.created_at)
          .sort()
          .pop();
        if (!lastCompleted) return { released: false, reason: "no_completed_job" };
        if (jobs.some((job) => job.status !== "completed" && job.created_at >= lastCompleted)) {
          return { released: false, reason: "job_retryable" };
        }
        const unfinished = this.db
          .prepare(
            "SELECT 1 FROM transcription_chunks WHERE media_id = ? AND status != 'completed'",
          )
          .get(mediaId);
        if (unfinished) return { released: false, reason: "chunks_pending" };
      }

      const deletedAt = new Date().toISOString();
      this.db
        .prepare("UPDATE media SET file_status = 'deleted', file_deleted_at = ? WHERE id = ?")
        .run(deletedAt, mediaId);
      this.db
        .prepare(
          `UPDATE sources SET media_file_status = 'deleted', media_file_deleted_at = ?, updated_at = ?
           WHERE media_id = ?`,
        )
        .run(deletedAt, deletedAt, mediaId);
      try {
        removeFile(media.path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          // Never leak the absolute path from the underlying fs error.
          throw new MediaCleanupError(mediaId, (error as NodeJS.ErrnoException).code);
        }
      }
      return { released: true, deletedAt };
    });
    return release();
  }

  /** Retries cleanup for media whose job completed but whose release never ran (e.g. a crash). */
  reconcileMediaRetention(removeFile: (path: string) => void): string[] {
    const released: string[] = [];
    for (const media of this.listMedia()) {
      if (media.fileStatus === "deleted") continue;
      try {
        if (this.releaseMediaSource(media.id, removeFile).released) released.push(media.id);
      } catch (error) {
        if (!(error instanceof MediaCleanupError)) throw error;
      }
    }
    return released;
  }

  addJob(job: Job): void {
    const sourceIds = [
      ...new Set(job.sourceIds?.length ? job.sourceIds : job.sourceId ? [job.sourceId] : []),
    ];
    job = { ...job, sourceId: sourceIds[0] ?? job.sourceId, sourceIds };
    this.db
      .prepare(
        `
      INSERT INTO jobs
      (id, workspace_id, source_id, media_id, status, goal, output_format, provider,
       rag_mode, rag_top_k, progress, error, stages, created_at, updated_at)
      VALUES (
        @id, @workspaceId, @sourceId, @mediaId, @status, @goal, @outputFormat,
        @provider, @ragMode, @ragTopK, @progress, @error, @stages, @createdAt, @updatedAt
      )
    `,
      )
      .run({
        id: job.id,
        workspaceId: job.workspaceId ?? null,
        sourceId: job.sourceId ?? null,
        mediaId: job.mediaId,
        ragMode: job.ragMode ? 1 : 0,
        ragTopK: job.ragTopK ?? 8,
        status: job.status,
        goal: job.goal,
        outputFormat: job.outputFormat,
        provider: job.provider,
        progress: job.progress,
        error: job.error ?? null,
        stages: JSON.stringify(job.stages),
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      });
    const insertSource = this.db.prepare(
      "INSERT INTO job_sources (job_id, source_id, position) VALUES (?, ?, ?)",
    );
    sourceIds.forEach((sourceId, index) => insertSource.run(job.id, sourceId, index));
    const mediaIds = [
      ...new Set(
        job.mediaIds?.length
          ? job.mediaIds
          : sourceIds
              .map((sourceId) => this.getSource(sourceId)?.mediaId)
              .filter((mediaId): mediaId is string => Boolean(mediaId)),
      ),
    ];
    if (!mediaIds.includes(job.mediaId)) mediaIds.unshift(job.mediaId);
    job = { ...job, mediaIds };
    const insertMedia = this.db.prepare(
      "INSERT INTO job_media (job_id, media_id, position) VALUES (?, ?, ?)",
    );
    mediaIds.forEach((mediaId, index) => insertMedia.run(job.id, mediaId, index));
  }

  listJobSourceIds(jobId: string): string[] {
    return (
      this.db
        .prepare("SELECT source_id FROM job_sources WHERE job_id = ? ORDER BY position")
        .all(jobId) as Array<{ source_id: string }>
    ).map((row) => row.source_id);
  }

  listJobMediaIds(jobId: string): string[] {
    const rows = this.db
      .prepare("SELECT media_id FROM job_media WHERE job_id = ? ORDER BY position")
      .all(jobId) as Array<{ media_id: string }>;
    const mediaIds = rows.map((row) => row.media_id);
    if (mediaIds.length) return mediaIds;
    const job = this.getJob(jobId);
    return job?.mediaId ? [job.mediaId] : [];
  }

  updateJob(
    id: string,
    update: Partial<Pick<Job, "status" | "progress" | "error" | "stages">>,
  ): void {
    const fields: string[] = [];
    const values: Record<string, unknown> = { id };
    if (update.status !== undefined) {
      fields.push("status = @status");
      values.status = update.status;
    }
    if (update.progress !== undefined) {
      fields.push("progress = @progress");
      values.progress = update.progress;
    }
    if (update.error !== undefined) {
      fields.push("error = @error");
      values.error = update.error;
    }
    if (update.stages !== undefined) {
      fields.push("stages = @stages");
      values.stages = JSON.stringify(update.stages);
    }
    fields.push("updated_at = @updatedAt");
    values.updatedAt = new Date().toISOString();
    this.db.prepare(`UPDATE jobs SET ${fields.join(", ")} WHERE id = @id`).run(values);
  }

  claimJob(id: string): boolean {
    const result = this.db
      .prepare(
        `
      UPDATE jobs
      SET status = 'running', progress = 0.05, updated_at = @updatedAt
      WHERE id = @id AND status = 'queued'
    `,
      )
      .run({ id, updatedAt: new Date().toISOString() });
    return result.changes === 1;
  }

  cancelJob(id: string, reason: string): Job | undefined {
    const result = this.db
      .prepare(
        `
      UPDATE jobs
      SET status = 'cancelled', error = @reason, updated_at = @updatedAt
      WHERE id = @id AND status IN ('queued', 'running')
    `,
      )
      .run({
        id,
        reason,
        updatedAt: new Date().toISOString(),
      });
    return result.changes === 1 ? this.getJob(id) : undefined;
  }

  getJob(id: string): Job | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as any;
    return row ? this.mapJob(row) : undefined;
  }

  listJobs(): Job[] {
    const rows = this.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as Array<any>;
    return rows.map((row) => this.mapJob(row));
  }

  replaceSegments(segments: TranscriptSegment[], jobId?: string): void {
    const mediaId = segments[0]?.mediaId;
    const transaction = this.db.transaction(() => {
      if (jobId) {
        this.db.prepare("DELETE FROM transcript_segments WHERE job_id = ?").run(jobId);
      } else if (mediaId) {
        this.db.prepare("DELETE FROM transcript_segments WHERE media_id = ?").run(mediaId);
      }
      if (segments.length === 0) return;
      const insert = this.db.prepare(`
        INSERT INTO transcript_segments
        (id, media_id, job_id, start_seconds, end_seconds, text, speaker)
        VALUES (@id, @mediaId, @jobId, @startSeconds, @endSeconds, @text, @speaker)
      `);
      for (const segment of segments) {
        insert.run({
          id: segment.id,
          mediaId: segment.mediaId,
          jobId: segment.jobId ?? jobId ?? null,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          text: segment.text,
          speaker: segment.speaker ?? null,
        });
      }
    });
    transaction();
  }

  saveTranscriptionChunk(chunk: TranscriptionChunk): void {
    this.db
      .prepare(
        `
      INSERT INTO transcription_chunks
      (id, media_id, chunk_index, start_seconds, end_seconds, status, input_hash,
       output_hash, provider, model_version, progress, segments_json, error, retryable)
      VALUES (@id, @mediaId, @chunkIndex, @startSeconds, @endSeconds, @status,
              @inputHash, @outputHash, @provider, @modelVersion, @progress,
              @segmentsJson, @error, @retryable)
      ON CONFLICT(media_id, chunk_index) DO UPDATE SET
        id = excluded.id,
        start_seconds = excluded.start_seconds,
        end_seconds = excluded.end_seconds,
        status = excluded.status,
        input_hash = excluded.input_hash,
        output_hash = excluded.output_hash,
        provider = excluded.provider,
        model_version = excluded.model_version,
        progress = excluded.progress,
        segments_json = excluded.segments_json,
        error = excluded.error,
        retryable = excluded.retryable
    `,
      )
      .run({
        id: chunk.id,
        mediaId: chunk.mediaId,
        chunkIndex: chunk.chunkIndex,
        startSeconds: chunk.startSeconds,
        endSeconds: chunk.endSeconds,
        status: chunk.status,
        inputHash: chunk.inputHash,
        outputHash: chunk.outputHash ?? null,
        provider: chunk.provider,
        modelVersion: chunk.modelVersion,
        progress: chunk.progress,
        segmentsJson: JSON.stringify(chunk.segments),
        error: chunk.error ?? null,
        retryable: chunk.retryable ? 1 : 0,
      });
  }

  getTranscriptionChunk(mediaId: string, chunkIndex: number): TranscriptionChunk | undefined {
    const row = this.db
      .prepare("SELECT * FROM transcription_chunks WHERE media_id = ? AND chunk_index = ?")
      .get(mediaId, chunkIndex) as any;
    return row ? this.mapTranscriptionChunk(row) : undefined;
  }

  listTranscriptionChunks(mediaId: string): TranscriptionChunk[] {
    const rows = this.db
      .prepare("SELECT * FROM transcription_chunks WHERE media_id = ? ORDER BY chunk_index")
      .all(mediaId) as Array<any>;
    return rows.map((row) => this.mapTranscriptionChunk(row));
  }

  listSegments(mediaId: string): TranscriptSegment[] {
    const rows = this.db
      .prepare("SELECT * FROM transcript_segments WHERE media_id = ? ORDER BY start_seconds")
      .all(mediaId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      mediaId: row.media_id,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      text: row.text,
      speaker: row.speaker ?? undefined,
      jobId: row.job_id ?? undefined,
    }));
  }

  listSegmentsForJob(jobId: string): TranscriptSegment[] {
    const rows = this.db
      .prepare("SELECT * FROM transcript_segments WHERE job_id = ? ORDER BY start_seconds")
      .all(jobId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      mediaId: row.media_id,
      jobId: row.job_id ?? undefined,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      text: row.text,
      speaker: row.speaker ?? undefined,
    }));
  }

  replaceEvidence(items: Evidence[], jobId?: string): void {
    const mediaId = items[0]?.mediaId;
    const transaction = this.db.transaction(() => {
      if (jobId) {
        this.db.prepare("DELETE FROM evidence WHERE job_id = ?").run(jobId);
      } else if (mediaId) {
        this.db.prepare("DELETE FROM evidence WHERE media_id = ?").run(mediaId);
      }
      if (items.length === 0) return;
      const insert = this.db.prepare(`
        INSERT INTO evidence
        (id, media_id, source_id, job_id, start_seconds, end_seconds, excerpt, confidence)
        VALUES (@id, @mediaId, @sourceId, @jobId, @startSeconds, @endSeconds, @excerpt, @confidence)
      `);
      for (const item of items)
        insert.run({
          id: item.id,
          mediaId: item.mediaId,
          sourceId: item.sourceId ?? null,
          jobId: item.jobId ?? jobId ?? null,
          startSeconds: item.startSeconds,
          endSeconds: item.endSeconds,
          excerpt: item.excerpt,
          confidence: item.confidence,
        });
    });
    transaction();
  }

  replaceRagEvidence(jobId: string, items: Evidence[]): void {
    const job = this.getJob(jobId);
    if (!job?.workspaceId) throw new Error("RAG job workspace is required");
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM rag_evidence WHERE job_id = ?").run(jobId);
      const insert = this.db.prepare(`
        INSERT INTO rag_evidence (
          id, workspace_id, source_id, media_id, document_id, chunk_id, job_id,
          offset_start, offset_end, page_start, page_end, start_seconds,
          end_seconds, excerpt, confidence, created_at
        )
        VALUES (
          @id, @workspaceId, @sourceId, @mediaId, @documentId, @chunkId, @jobId,
          @offsetStart, @offsetEnd, @pageStart, @pageEnd, @startSeconds,
          @endSeconds, @excerpt, @confidence, @createdAt
        )
      `);
      for (const item of items) {
        if (
          !item.sourceId ||
          !item.documentId ||
          !item.chunkId ||
          item.offsetStart === undefined ||
          item.offsetEnd === undefined ||
          item.offsetEnd <= item.offsetStart
        ) {
          throw new Error("Invalid RAG evidence");
        }
        const chunk = this.db
          .prepare(
            `
          SELECT c.workspace_id, c.source_id, c.document_id,
            c.offset_start AS chunk_offset_start,
            c.offset_end AS chunk_offset_end,
            c.page_start AS chunk_page_start,
            c.page_end AS chunk_page_end,
            c.start_seconds AS chunk_start_seconds,
            c.end_seconds AS chunk_end_seconds,
            d.char_length AS document_char_length,
            d.page_count AS document_page_count,
            d.duration_seconds AS document_duration_seconds
          FROM normalized_chunks c
          JOIN normalized_documents d ON d.id = c.document_id
          WHERE c.id = ?
        `,
          )
          .get(item.chunkId) as
          | {
              workspace_id: string;
              source_id: string;
              document_id: string;
              chunk_offset_start: number;
              chunk_offset_end: number;
              chunk_page_start: number | null;
              chunk_page_end: number | null;
              chunk_start_seconds: number | null;
              chunk_end_seconds: number | null;
              document_char_length: number | null;
              document_page_count: number | null;
              document_duration_seconds: number | null;
            }
          | undefined;
        if (
          !chunk ||
          chunk.workspace_id !== job.workspaceId ||
          chunk.source_id !== item.sourceId ||
          chunk.document_id !== item.documentId
        ) {
          throw new Error("RAG evidence leaks outside the retrieval workspace");
        }
        if (
          item.offsetStart < chunk.chunk_offset_start ||
          item.offsetEnd > chunk.chunk_offset_end ||
          (chunk.document_char_length !== null && item.offsetEnd > chunk.document_char_length) ||
          (item.pageStart !== undefined &&
            chunk.chunk_page_start !== null &&
            item.pageStart < chunk.chunk_page_start) ||
          (item.pageEnd !== undefined &&
            chunk.chunk_page_end !== null &&
            item.pageEnd > chunk.chunk_page_end) ||
          (chunk.document_page_count !== null &&
            ((item.pageStart !== undefined && item.pageStart > chunk.document_page_count) ||
              (item.pageEnd !== undefined && item.pageEnd > chunk.document_page_count))) ||
          (item.startSeconds !== undefined &&
            chunk.chunk_start_seconds !== null &&
            item.startSeconds < chunk.chunk_start_seconds) ||
          (item.endSeconds !== undefined &&
            chunk.chunk_end_seconds !== null &&
            item.endSeconds > chunk.chunk_end_seconds) ||
          (chunk.document_duration_seconds !== null &&
            item.endSeconds !== undefined &&
            item.endSeconds > chunk.document_duration_seconds)
        ) {
          throw new Error("RAG evidence exceeds persisted chunk bounds");
        }
        insert.run({
          id: item.id,
          workspaceId: job.workspaceId,
          sourceId: item.sourceId,
          mediaId: item.mediaId ?? null,
          documentId: item.documentId,
          chunkId: item.chunkId,
          jobId,
          offsetStart: item.offsetStart,
          offsetEnd: item.offsetEnd,
          pageStart: item.pageStart ?? null,
          pageEnd: item.pageEnd ?? null,
          startSeconds: item.startSeconds ?? null,
          endSeconds: item.endSeconds ?? null,
          excerpt: item.excerpt,
          confidence: item.confidence,
          createdAt: new Date().toISOString(),
        });
      }
    });
    transaction();
  }

  listRagEvidence(jobId: string): Evidence[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM rag_evidence
      WHERE job_id = ?
      ORDER BY offset_start, chunk_id
    `,
      )
      .all(jobId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id ?? undefined,
      sourceId: row.source_id,
      mediaId: row.media_id ?? undefined,
      documentId: row.document_id,
      chunkId: row.chunk_id,
      evidenceKind: "text",
      offsetStart: row.offset_start,
      offsetEnd: row.offset_end,
      pageStart: row.page_start ?? undefined,
      pageEnd: row.page_end ?? undefined,
      startSeconds: row.start_seconds ?? undefined,
      endSeconds: row.end_seconds ?? undefined,
      excerpt: row.excerpt,
      confidence: row.confidence,
    }));
  }

  listEvidence(mediaId: string): Evidence[] {
    const rows = this.db
      .prepare("SELECT * FROM evidence WHERE media_id = ? ORDER BY start_seconds")
      .all(mediaId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      mediaId: row.media_id,
      sourceId: row.source_id ?? undefined,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      excerpt: row.excerpt,
      confidence: row.confidence,
      jobId: row.job_id ?? undefined,
    }));
  }

  listEvidenceForJob(jobId: string): Evidence[] {
    const rows = this.db
      .prepare("SELECT * FROM evidence WHERE job_id = ? ORDER BY start_seconds")
      .all(jobId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      mediaId: row.media_id,
      sourceId: row.source_id ?? undefined,
      jobId: row.job_id ?? undefined,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      excerpt: row.excerpt,
      confidence: row.confidence,
    }));
  }

  createNormalizedDocument(document: NormalizedDocument): NormalizedDocument {
    const workspace = this.getWorkspace(document.workspaceId);
    if (!workspace) throw new Error("Workspace not found");
    const source = this.getSource(document.sourceId);
    if (!source) throw new Error("Source not found");
    if (source.workspaceId !== document.workspaceId) {
      throw new Error("Source belongs to another workspace");
    }
    this.db
      .prepare(
        `
      INSERT INTO normalized_documents (
        id, workspace_id, source_id, name, source_type, sha256, path,
        mime_type, char_length, page_count, duration_seconds, status,
        created_at, updated_at
      )
      VALUES (
        @id, @workspaceId, @sourceId, @name, @sourceType, @sha256, @path,
        @mimeType, @charLength, @pageCount, @durationSeconds, @status,
        @createdAt, @updatedAt
      )
    `,
      )
      .run({
        id: document.id,
        workspaceId: document.workspaceId,
        sourceId: document.sourceId,
        name: document.name,
        sourceType: document.sourceType,
        sha256: document.sha256,
        path: document.path ?? null,
        mimeType: document.mimeType ?? null,
        charLength: document.charLength ?? null,
        pageCount: document.pageCount ?? null,
        durationSeconds: document.durationSeconds ?? null,
        status: document.status,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
      });
    return this.getNormalizedDocument(document.id) ?? document;
  }

  getNormalizedDocument(id: string): NormalizedDocument | undefined {
    const row = this.db.prepare("SELECT * FROM normalized_documents WHERE id = ?").get(id) as any;
    return row ? this.mapNormalizedDocument(row) : undefined;
  }

  updateNormalizedDocument(
    id: string,
    update: Partial<
      Pick<
        NormalizedDocument,
        "status" | "charLength" | "pageCount" | "durationSeconds" | "updatedAt"
      >
    >,
  ): void {
    const fields: string[] = [];
    const values: Record<string, unknown> = { id };
    if (update.status !== undefined) {
      fields.push("status = @status");
      values.status = update.status;
    }
    if (update.charLength !== undefined) {
      fields.push("char_length = @charLength");
      values.charLength = update.charLength;
    }
    if (update.pageCount !== undefined) {
      fields.push("page_count = @pageCount");
      values.pageCount = update.pageCount;
    }
    if (update.durationSeconds !== undefined) {
      fields.push("duration_seconds = @durationSeconds");
      values.durationSeconds = update.durationSeconds;
    }
    fields.push("updated_at = @updatedAt");
    values.updatedAt = update.updatedAt ?? new Date().toISOString();
    this.db
      .prepare(`UPDATE normalized_documents SET ${fields.join(", ")} WHERE id = @id`)
      .run(values);
  }

  replaceNormalizedChunks(chunks: NormalizedChunk[], documentIdOverride?: string): void {
    const documentId = chunks[0]?.documentId ?? documentIdOverride;
    if (!documentId) throw new Error("Normalized document ID is required");
    const document = this.getNormalizedDocument(documentId);
    if (!document) throw new Error("Normalized document not found");
    const seenIndexes = new Set<number>();
    for (const chunk of chunks) {
      if (
        chunk.workspaceId !== document.workspaceId ||
        chunk.sourceId !== document.sourceId ||
        chunk.documentId !== documentId ||
        seenIndexes.has(chunk.chunkIndex) ||
        chunk.offsetStart < 0 ||
        chunk.offsetEnd <= chunk.offsetStart ||
        (document.charLength !== undefined && chunk.offsetEnd > document.charLength) ||
        (document.pageCount !== undefined &&
          chunk.pageStart !== undefined &&
          chunk.pageStart > document.pageCount) ||
        (document.pageCount !== undefined &&
          chunk.pageEnd !== undefined &&
          chunk.pageEnd > document.pageCount) ||
        (document.durationSeconds !== undefined &&
          chunk.startSeconds !== undefined &&
          chunk.startSeconds < 0) ||
        (document.durationSeconds !== undefined &&
          chunk.endSeconds !== undefined &&
          (chunk.startSeconds === undefined ||
            chunk.endSeconds <= chunk.startSeconds ||
            chunk.endSeconds > document.durationSeconds)) ||
        !chunk.content.trim()
      ) {
        throw new Error("Invalid normalized chunk");
      }
      seenIndexes.add(chunk.chunkIndex);
    }
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM normalized_chunks WHERE document_id = ?").run(documentId);
      const insert = this.db.prepare(`
        INSERT INTO normalized_chunks (
          id, workspace_id, source_id, document_id, chunk_index, content,
          content_hash, offset_start, offset_end, page_start, page_end,
          start_seconds, end_seconds, created_at
        )
        VALUES (
          @id, @workspaceId, @sourceId, @documentId, @chunkIndex, @content,
          @contentHash, @offsetStart, @offsetEnd, @pageStart, @pageEnd,
          @startSeconds, @endSeconds, @createdAt
        )
      `);
      for (const chunk of chunks) {
        insert.run({
          id: chunk.id,
          workspaceId: chunk.workspaceId,
          sourceId: chunk.sourceId,
          documentId: chunk.documentId,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          contentHash: chunk.contentHash,
          offsetStart: chunk.offsetStart,
          offsetEnd: chunk.offsetEnd,
          pageStart: chunk.pageStart ?? null,
          pageEnd: chunk.pageEnd ?? null,
          startSeconds: chunk.startSeconds ?? null,
          endSeconds: chunk.endSeconds ?? null,
          createdAt: chunk.createdAt,
        });
      }
    });
    transaction();
  }

  listNormalizedChunks(documentId: string): NormalizedChunk[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM normalized_chunks
      WHERE document_id = ?
      ORDER BY chunk_index
    `,
      )
      .all(documentId) as Array<any>;
    return rows.map((row) => this.mapNormalizedChunk(row));
  }

  replaceChunkSummaries(summaries: ChunkSummary[]): void {
    if (summaries.length === 0) return;
    const documentId = summaries[0].documentId;
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM chunk_summaries WHERE document_id = ?").run(documentId);
      const insert = this.db.prepare(`
        INSERT INTO chunk_summaries (
          id, workspace_id, source_id, document_id, chunk_id, summary,
          content_hash, input_hash, start_seconds, end_seconds, created_at
        ) VALUES (
          @id, @workspaceId, @sourceId, @documentId, @chunkId, @summary,
          @contentHash, @inputHash, @startSeconds, @endSeconds, @createdAt
        )
      `);
      for (const summary of summaries) {
        if (
          summary.documentId !== documentId ||
          summary.summary.length > 500 ||
          !summary.summary.trim()
        ) {
          throw new Error("Invalid chunk summary");
        }
        insert.run({
          id: summary.id,
          workspaceId: summary.workspaceId,
          sourceId: summary.sourceId,
          documentId: summary.documentId,
          chunkId: summary.chunkId,
          summary: summary.summary,
          contentHash: summary.contentHash,
          inputHash: summary.inputHash,
          startSeconds: summary.startSeconds ?? null,
          endSeconds: summary.endSeconds ?? null,
          createdAt: summary.createdAt,
        });
      }
    });
    transaction();
  }

  listChunkSummaries(documentId: string): ChunkSummary[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM chunk_summaries
      WHERE document_id = ?
      ORDER BY created_at, id
    `,
      )
      .all(documentId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      sourceId: row.source_id,
      documentId: row.document_id,
      chunkId: row.chunk_id,
      summary: row.summary,
      contentHash: row.content_hash,
      inputHash: row.input_hash,
      startSeconds: row.start_seconds ?? undefined,
      endSeconds: row.end_seconds ?? undefined,
      createdAt: row.created_at,
    }));
  }

  replaceSectionSummaries(summaries: SectionSummary[]): void {
    if (summaries.length === 0) return;
    const documentId = summaries[0].documentId;
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM section_summaries WHERE document_id = ?").run(documentId);
      const insert = this.db.prepare(`
        INSERT INTO section_summaries (
          id, workspace_id, source_id, document_id, section_index, summary,
          content_hash, chunk_start_index, chunk_end_index, start_seconds,
          end_seconds, created_at
        ) VALUES (
          @id, @workspaceId, @sourceId, @documentId, @sectionIndex, @summary,
          @contentHash, @chunkStartIndex, @chunkEndIndex, @startSeconds,
          @endSeconds, @createdAt
        )
      `);
      for (const summary of summaries) {
        if (summary.documentId !== documentId || summary.summary.length > 4000) {
          throw new Error("Invalid section summary");
        }
        insert.run({
          id: summary.id,
          workspaceId: summary.workspaceId,
          sourceId: summary.sourceId,
          documentId: summary.documentId,
          sectionIndex: summary.sectionIndex,
          summary: summary.summary,
          contentHash: summary.contentHash,
          chunkStartIndex: summary.chunkStartIndex,
          chunkEndIndex: summary.chunkEndIndex,
          startSeconds: summary.startSeconds ?? null,
          endSeconds: summary.endSeconds ?? null,
          createdAt: summary.createdAt,
        });
      }
    });
    transaction();
  }

  listSectionSummaries(documentId: string): SectionSummary[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM section_summaries
      WHERE document_id = ?
      ORDER BY section_index
    `,
      )
      .all(documentId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      sourceId: row.source_id,
      documentId: row.document_id,
      sectionIndex: row.section_index,
      summary: row.summary,
      contentHash: row.content_hash,
      chunkStartIndex: row.chunk_start_index,
      chunkEndIndex: row.chunk_end_index,
      startSeconds: row.start_seconds ?? undefined,
      endSeconds: row.end_seconds ?? undefined,
      createdAt: row.created_at,
    }));
  }

  saveDocumentOverview(overview: DocumentOverview): void {
    this.db
      .prepare(
        `
      INSERT INTO document_overviews (
        document_id, workspace_id, source_id, overview, content_hash,
        provider, model_version, created_at, updated_at
      ) VALUES (
        @documentId, @workspaceId, @sourceId, @overview, @contentHash,
        @provider, @modelVersion, @createdAt, @updatedAt
      )
      ON CONFLICT(document_id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        source_id = excluded.source_id,
        overview = excluded.overview,
        content_hash = excluded.content_hash,
        provider = excluded.provider,
        model_version = excluded.model_version,
        updated_at = excluded.updated_at
    `,
      )
      .run({
        documentId: overview.documentId,
        workspaceId: overview.workspaceId,
        sourceId: overview.sourceId,
        overview: overview.overview,
        contentHash: overview.contentHash,
        provider: overview.provider,
        modelVersion: overview.modelVersion,
        createdAt: overview.createdAt,
        updatedAt: overview.updatedAt,
      });
  }

  getDocumentOverview(documentId: string): DocumentOverview | undefined {
    const row = this.db
      .prepare("SELECT * FROM document_overviews WHERE document_id = ?")
      .get(documentId) as any;
    return row
      ? {
          documentId: row.document_id,
          workspaceId: row.workspace_id,
          sourceId: row.source_id,
          overview: row.overview,
          contentHash: row.content_hash,
          provider: row.provider,
          modelVersion: row.model_version,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }
      : undefined;
  }

  searchChunks(
    workspaceId: string,
    query: string,
    limit = 8,
    sourceFilter?: string | string[],
  ): ChunkSearchResult[] {
    const sourceIds = [
      ...new Set(
        (Array.isArray(sourceFilter) ? sourceFilter : sourceFilter ? [sourceFilter] : []).filter(
          Boolean,
        ),
      ),
    ];
    if (!workspaceId.trim()) {
      throw new Error("Workspace ID is required for chunk retrieval");
    }
    if (!this.getWorkspace(workspaceId)) {
      throw new Error("Workspace not found");
    }
    const trimmed = query.trim();
    if (!trimmed) return [];
    for (const sourceId of sourceIds) {
      const source = this.getSource(sourceId);
      if (!source || source.workspaceId !== workspaceId) {
        throw new Error("Source does not belong to retrieval workspace");
      }
    }
    const match = `"${trimmed.replace(/"/g, '""')}"`;
    const conditions = ["chunk_search MATCH @query", "workspace_id = @workspaceId"];
    const values: Record<string, unknown> = {
      query: match,
      workspaceId,
      limit: Math.max(1, Math.min(limit, 50)),
    };
    if (sourceIds.length) {
      conditions.push(`source_id IN (${sourceIds.map((_, i) => `@source${i}`).join(", ")})`);
      sourceIds.forEach((sourceId, i) => {
        values[`source${i}`] = sourceId;
      });
    }
    const rows = this.db
      .prepare(
        `
      SELECT content, workspace_id, source_id, document_id, chunk_id,
        bm25(chunk_search) AS rank
      FROM chunk_search
      WHERE ${conditions.join(" AND ")}
      ORDER BY rank ASC
      LIMIT @limit
    `,
      )
      .all(values) as Array<any>;
    return rows.map((row) => {
      const chunk = this.db
        .prepare("SELECT * FROM normalized_chunks WHERE id = ?")
        .get(row.chunk_id) as any;
      if (!chunk) throw new Error("Indexed chunk not found");
      const mapped = this.mapNormalizedChunk(chunk);
      return {
        chunk: mapped,
        rank: Number(row.rank),
        excerpt: mapped.content.slice(0, 500),
      };
    });
  }

  saveIngestStage(stage: IngestStage): void {
    this.db
      .prepare(
        `
      INSERT INTO ingest_stages (
        id, document_id, workspace_id, stage_name, status, input_hash,
        output_hash, provider, model_version, progress, error_json,
        retryable, created_at, updated_at
      )
      VALUES (
        @id, @documentId, @workspaceId, @stageName, @status, @inputHash,
        @outputHash, @provider, @modelVersion, @progress, @errorJson,
        @retryable, @createdAt, @updatedAt
      )
      ON CONFLICT(document_id, stage_name) DO UPDATE SET
        id = excluded.id,
        status = excluded.status,
        input_hash = excluded.input_hash,
        output_hash = excluded.output_hash,
        provider = excluded.provider,
        model_version = excluded.model_version,
        progress = excluded.progress,
        error_json = excluded.error_json,
        retryable = excluded.retryable,
        updated_at = excluded.updated_at
    `,
      )
      .run({
        id: stage.id,
        documentId: stage.documentId,
        workspaceId: stage.workspaceId,
        stageName: stage.stageName,
        status: stage.status,
        inputHash: stage.inputHash,
        outputHash: stage.outputHash ?? null,
        provider: stage.provider,
        modelVersion: stage.modelVersion,
        progress: stage.progress,
        errorJson: stage.error ? JSON.stringify(stage.error) : null,
        retryable: stage.retryable ? 1 : 0,
        createdAt: stage.createdAt,
        updatedAt: stage.updatedAt,
      });
  }

  getIngestStage(documentId: string, stageName: string): IngestStage | undefined {
    const row = this.db
      .prepare(
        `
      SELECT * FROM ingest_stages
      WHERE document_id = ? AND stage_name = ?
    `,
      )
      .get(documentId, stageName) as any;
    return row ? this.mapIngestStage(row) : undefined;
  }

  listIngestStages(documentId: string): IngestStage[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM ingest_stages
      WHERE document_id = ?
      ORDER BY created_at
    `,
      )
      .all(documentId) as Array<any>;
    return rows.map((row) => this.mapIngestStage(row));
  }

  addOutput(output: OutputArtifact): void {
    this.db
      .prepare(
        `
      INSERT INTO output_artifacts (id, job_id, format, content_json, created_at)
      VALUES (@id, @jobId, @format, @contentJson, @createdAt)
    `,
      )
      .run({
        id: output.id,
        jobId: output.jobId,
        format: output.format,
        contentJson: JSON.stringify(output.contentJson),
        createdAt: output.createdAt,
      });
  }

  completeJob(
    id: string,
    output: OutputArtifact,
    stages: Job["stages"],
  ): OutputArtifact | undefined {
    const transaction = this.db.transaction(() => {
      const update = this.db
        .prepare(
          `
        UPDATE jobs
        SET status = 'completed', progress = 1, stages = @stages, updated_at = @updatedAt
        WHERE id = @id AND status = 'running'
      `,
        )
        .run({
          id,
          stages: JSON.stringify(stages),
          updatedAt: new Date().toISOString(),
        });
      if (update.changes !== 1) return undefined;
      this.addOutput(output);
      return output;
    });
    return transaction();
  }

  getOutput(jobId: string): OutputArtifact | undefined {
    const row = this.db
      .prepare("SELECT * FROM output_artifacts WHERE job_id = ?")
      .get(jobId) as any;
    if (!row) return undefined;
    return {
      id: row.id,
      jobId: row.job_id,
      format: row.format as OutputFormat,
      contentJson: JSON.parse(row.content_json),
      createdAt: row.created_at,
    };
  }

  createWorkspace(workspace: Workspace): Workspace {
    this.db
      .prepare(
        `
      INSERT INTO workspaces (id, name, description, created_at, updated_at)
      VALUES (@id, @name, @description, @createdAt, @updatedAt)
    `,
      )
      .run({
        id: workspace.id,
        name: workspace.name,
        description: workspace.description ?? null,
        createdAt: workspace.createdAt,
        updatedAt: workspace.updatedAt,
      });
    return this.getWorkspace(workspace.id) ?? workspace;
  }

  ensureDefaultWorkspace(): Workspace {
    const existing = this.listWorkspaces()[0];
    if (existing) return existing;
    const now = new Date().toISOString();
    return this.createWorkspace({
      id: "workspace-default",
      name: "Personal Workspace",
      description: "Default workspace for local media",
      createdAt: now,
      updatedAt: now,
    });
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) as any;
    return row
      ? {
          id: row.id,
          name: row.name,
          description: row.description ?? undefined,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }
      : undefined;
  }

  updateWorkspace(
    id: string,
    changes: { name?: string; description?: string },
  ): Workspace | undefined {
    const current = this.getWorkspace(id);
    if (!current) return undefined;
    const name = changes.name?.trim() || current.name;
    const description =
      changes.description === undefined
        ? current.description
        : changes.description.trim() || undefined;
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE workspaces SET name = @name, description = @description, updated_at = @updatedAt WHERE id = @id",
      )
      .run({ id, name, description: description ?? null, updatedAt });
    return this.getWorkspace(id);
  }

  deleteWorkspace(id: string): boolean {
    const media = this.db
      .prepare("SELECT id, path FROM media WHERE workspace_id = ?")
      .all(id) as Array<{ id: string; path: string }>;
    const jobs = this.db.prepare("SELECT id FROM jobs WHERE workspace_id = ?").all(id) as Array<{
      id: string;
    }>;
    const mediaIds = media.map((item) => item.id);
    const jobIds = jobs.map((item) => item.id);
    const result = this.db.transaction(() => {
      if (this.hasActiveJobs("workspace_id", id) || this.hasActiveJobsForMedia(mediaIds)) {
        throw new ResourceInUseError();
      }
      if (jobIds.length) {
        const placeholders = jobIds.map(() => "?").join(",");
        this.db
          .prepare(`DELETE FROM output_artifacts WHERE job_id IN (${placeholders})`)
          .run(...jobIds);
        this.db.prepare(`DELETE FROM jobs WHERE id IN (${placeholders})`).run(...jobIds);
      }
      this.purgeMedia(mediaIds);
      this.db.prepare("DELETE FROM content_search WHERE workspace_id = ?").run(id);
      this.db.prepare("DELETE FROM source_chunks WHERE workspace_id = ?").run(id);
      this.db.prepare("DELETE FROM sources WHERE workspace_id = ?").run(id);
      return this.db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
    })();
    if (result.changes > 0) this.removeFiles(media);
    return result.changes > 0;
  }

  private hasActiveJobs(column: "workspace_id" | "source_id" | "id", value: string): boolean {
    const linked =
      column === "source_id"
        ? ` OR id IN (SELECT job_id FROM job_sources WHERE source_id = @value)`
        : "";
    return !!this.db
      .prepare(
        `SELECT 1 FROM jobs WHERE (${column} = @value${linked})
         AND status IN ('queued', 'running') LIMIT 1`,
      )
      .get({ value });
  }

  private hasActiveJobsForMedia(mediaIds: string[]): boolean {
    if (!mediaIds.length) return false;
    const placeholders = mediaIds.map(() => "?").join(",");
    return !!this.db
      .prepare(
        `SELECT 1 FROM jobs WHERE (media_id IN (${placeholders})
         OR id IN (SELECT js.job_id FROM job_sources js JOIN sources s ON s.id = js.source_id
                   WHERE s.media_id IN (${placeholders})))
         AND status IN ('queued', 'running') LIMIT 1`,
      )
      .get(...mediaIds, ...mediaIds);
  }

  /** Deletes media rows and their derived transcript data; files are removed separately. */
  private purgeMedia(mediaIds: string[]): void {
    if (!mediaIds.length) return;
    const placeholders = mediaIds.map(() => "?").join(",");
    this.db.prepare(`DELETE FROM evidence WHERE media_id IN (${placeholders})`).run(...mediaIds);
    this.db
      .prepare(`DELETE FROM transcript_segments WHERE media_id IN (${placeholders})`)
      .run(...mediaIds);
    this.db
      .prepare(`DELETE FROM transcription_chunks WHERE media_id IN (${placeholders})`)
      .run(...mediaIds);
    this.db
      .prepare(`DELETE FROM content_search WHERE media_id IN (${placeholders})`)
      .run(...mediaIds);
    this.db.prepare(`DELETE FROM media WHERE id IN (${placeholders})`).run(...mediaIds);
  }

  /** Removes files after the rows are committed; only a missing file is ignored. */
  private removeFiles(media: Array<{ id: string; path: string }>): void {
    let failure: MediaCleanupError | undefined;
    for (const item of media) {
      try {
        unlinkSync(item.path);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") failure ??= new MediaCleanupError(item.id, code);
      }
    }
    if (failure) throw failure;
  }

  listWorkspaces(): Workspace[] {
    const rows = this.db
      .prepare("SELECT * FROM workspaces ORDER BY created_at DESC")
      .all() as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  createSource(source: Source): Source {
    if (source.mediaId) {
      const media = this.getMedia(source.mediaId);
      if (!media) throw new Error("Media not found");
      if (media.workspaceId && media.workspaceId !== source.workspaceId) {
        throw new Error("Media belongs to another workspace");
      }
    }
    const create = this.db.transaction(() => {
      this.db
        .prepare(
          `
        INSERT INTO sources (
          id, workspace_id, name, source_type, media_id, external_uri,
          status, created_at, updated_at
        )
        VALUES (
          @id, @workspaceId, @name, @sourceType, @mediaId, @externalUri,
          @status, @createdAt, @updatedAt
        )
      `,
        )
        .run({
          id: source.id,
          workspaceId: source.workspaceId,
          name: source.name,
          sourceType: source.sourceType,
          mediaId: source.mediaId ?? null,
          externalUri: source.externalUri ?? null,
          status: source.status,
          createdAt: source.createdAt,
          updatedAt: source.updatedAt,
        });
      if (source.mediaId) {
        this.db
          .prepare(
            `
          UPDATE media SET workspace_id = @workspaceId, source_id = @sourceId
          WHERE id = @mediaId
        `,
          )
          .run({
            workspaceId: source.workspaceId,
            sourceId: source.id,
            mediaId: source.mediaId,
          });
        this.reindexMedia(source.mediaId);
      }
    });
    create();
    return this.getSource(source.id) ?? source;
  }

  updateSource(id: string, changes: { name?: string }): Source | undefined {
    const current = this.getSource(id);
    if (!current) return undefined;
    const name = changes.name?.trim() || current.name;
    const updatedAt = new Date().toISOString();
    this.db
      .prepare("UPDATE sources SET name = @name, updated_at = @updatedAt WHERE id = @id")
      .run({ id, name, updatedAt });
    return this.getSource(id);
  }

  deleteJob(id: string): boolean {
    const orphaned: Array<{ id: string; path: string }> = [];
    const result = this.db.transaction(() => {
      if (this.hasActiveJobs("id", id)) throw new ResourceInUseError();
      const job = this.getJob(id);
      this.db.prepare("DELETE FROM output_artifacts WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM evidence WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM transcript_segments WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM content_search WHERE job_id = ?").run(id);
      const deleted = this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
      // Media whose source was removed is only kept for outcomes; reclaim it with the last one.
      const media = job ? this.getMedia(job.mediaId) : undefined;
      if (
        media &&
        !media.sourceId &&
        !this.db.prepare("SELECT 1 FROM jobs WHERE media_id = ? LIMIT 1").get(media.id)
      ) {
        this.purgeMedia([media.id]);
        orphaned.push({ id: media.id, path: media.path });
      }
      return deleted;
    })();
    if (result.changes > 0) this.removeFiles(orphaned);
    return result.changes > 0;
  }

  /**
   * Removes a source. Outcomes made from it survive but lose the link. Media that no
   * outcome references is deleted together with its file; media still used by an
   * outcome is kept so that outcome's transcript and player keep working.
   */
  deleteSource(id: string): boolean {
    const removedMedia: Array<{ id: string; path: string }> = [];
    const result = this.db.transaction(() => {
      const affected = this.db
        .prepare(
          `
        SELECT id, path FROM media WHERE source_id = ?
        UNION
        SELECT media.id, media.path FROM media JOIN jobs ON jobs.media_id = media.id
        WHERE jobs.source_id = ?
        UNION
        SELECT media.id, media.path FROM media JOIN job_media jm ON jm.media_id = media.id
        JOIN job_sources js ON js.job_id = jm.job_id
        WHERE js.source_id = ?
      `,
        )
        .all(id, id, id) as Array<{ id: string; path: string }>;
      const mediaIds = affected.map((item) => item.id);
      if (this.hasActiveJobs("source_id", id) || this.hasActiveJobsForMedia(mediaIds)) {
        throw new ResourceInUseError();
      }
      this.db.prepare("UPDATE media SET source_id = NULL WHERE source_id = ?").run(id);
      this.db.prepare("UPDATE jobs SET source_id = NULL WHERE source_id = ?").run(id);
      this.db.prepare("UPDATE evidence SET source_id = NULL WHERE source_id = ?").run(id);
      this.db.prepare("DELETE FROM source_chunks WHERE source_id = ?").run(id);
      this.db.prepare("DELETE FROM content_search WHERE source_id = ?").run(id);
      const deleted = this.db.prepare("DELETE FROM sources WHERE id = ?").run(id);
      this.db
        .prepare(
          `
        UPDATE jobs
        SET source_id = (
          SELECT js.source_id FROM job_sources js
          WHERE js.job_id = jobs.id ORDER BY js.position LIMIT 1
        )
        WHERE source_id IS NULL
          AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = jobs.id)
      `,
        )
        .run();
      const unused = affected.filter(
        (item) =>
          !this.db
            .prepare(
              "SELECT 1 FROM jobs WHERE media_id = ? UNION SELECT 1 FROM job_media WHERE media_id = ? LIMIT 1",
            )
            .get(item.id, item.id),
      );
      this.purgeMedia(unused.map((item) => item.id));
      removedMedia.push(...unused);
      for (const item of affected) {
        if (!unused.includes(item)) this.reindexMedia(item.id);
      }
      return deleted;
    })();
    if (result.changes > 0) this.removeFiles(removedMedia);
    return result.changes > 0;
  }

  addSource(source: Source & { kind?: "media" | "document"; tags?: string[] }): Source {
    const created = this.createSource({
      id: source.id,
      workspaceId: source.workspaceId,
      name: source.name,
      sourceType: source.sourceType ?? (source.kind === "document" ? "text" : "media"),
      mediaId: source.mediaId,
      externalUri: source.externalUri,
      status: source.status ?? "ready",
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    });
    for (const name of source.tags ?? []) {
      const existing = this.db
        .prepare("SELECT id FROM source_tags WHERE workspace_id = ? AND name = ?")
        .get(source.workspaceId, name) as { id: string } | undefined;
      const tagId = existing?.id ?? randomUUID();
      if (!existing) {
        this.createSourceTag({
          id: tagId,
          workspaceId: source.workspaceId,
          name,
          createdAt: source.createdAt,
        });
      }
      this.tagSource(source.id, tagId);
    }
    return this.getSource(created.id) ?? created;
  }

  search(query: string, workspaceId?: string, sourceId?: string | string[]): SearchResult[] {
    return this.searchContent(query, workspaceId, sourceId).map((result) => {
      const kind = result.entityType;
      const startSeconds = result.startSeconds;
      let documentEvidence: { charStart?: number; charEnd?: number; pageNumber?: number } = {};
      if (result.entityType === "document") {
        const chunk = this.db
          .prepare("SELECT char_start, char_end, page_number FROM document_chunks WHERE id = ?")
          .get(result.entityId) as
          { char_start: number; char_end: number; page_number: number | null } | undefined;
        if (chunk) {
          documentEvidence = {
            charStart: chunk.char_start,
            charEnd: chunk.char_end,
            pageNumber: chunk.page_number ?? undefined,
          };
        }
      }
      return {
        ...result,
        ...documentEvidence,
        id: result.entityId,
        kind,
        text: result.excerpt,
        timestampUrl:
          result.mediaId && result.workspaceId && typeof startSeconds === "number"
            ? `/media/${result.mediaId}/file?workspaceId=${encodeURIComponent(result.workspaceId)}&t=${Math.floor(startSeconds)}`
            : undefined,
      };
    });
  }

  private reindexMedia(mediaId: string): void {
    this.db.prepare("DELETE FROM content_search WHERE media_id = ?").run(mediaId);
    this.db
      .prepare(
        `
      INSERT INTO content_search (
        entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content
      )
      SELECT 'transcript', ts.id,
        COALESCE(j.workspace_id, m.workspace_id),
        COALESCE(j.source_id, m.source_id),
        ts.media_id, ts.job_id, ts.start_seconds, ts.end_seconds, ts.text
      FROM transcript_segments ts
      JOIN media m ON m.id = ts.media_id
      LEFT JOIN jobs j ON j.id = ts.job_id
      WHERE ts.media_id = ?
    `,
      )
      .run(mediaId);
    this.db
      .prepare(
        `
      INSERT INTO content_search (
        entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content
      )
      SELECT 'output', oa.id,
        j.workspace_id, j.source_id, j.media_id, oa.job_id,
        NULL, NULL, oa.content_json
      FROM output_artifacts oa
      JOIN jobs j ON j.id = oa.job_id
      WHERE j.media_id = ?
    `,
      )
      .run(mediaId);
  }

  private reindexDocumentSource(sourceId: string): void {
    this.db.prepare("DELETE FROM content_search WHERE source_id = ?").run(sourceId);
    this.db
      .prepare(
        `
      INSERT INTO content_search (
        entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content
      )
      SELECT 'document', dc.id, dc.workspace_id, dc.source_id,
        dc.media_id, NULL, dc.char_start, dc.char_end, dc.text
      FROM document_chunks dc
      WHERE dc.source_id = ?
    `,
      )
      .run(sourceId);
  }

  getSource(id: string): Source | undefined {
    const row = this.db.prepare("SELECT * FROM sources WHERE id = ?").get(id) as any;
    return row ? this.mapSource(row) : undefined;
  }

  listSources(workspaceId?: string): Source[] {
    const rows = workspaceId
      ? (this.db
          .prepare("SELECT * FROM sources WHERE workspace_id = ? ORDER BY created_at DESC")
          .all(workspaceId) as Array<any>)
      : (this.db.prepare("SELECT * FROM sources ORDER BY created_at DESC").all() as Array<any>);
    return rows.map((row) => this.mapSource(row));
  }

  getIndexingStatus(workspaceId: string): {
    workspaceId: string;
    sourceCount: number;
    documentChunkCount: number;
    processingSourceCount: number;
  } {
    const sourceCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM sources WHERE workspace_id = ?")
        .get(workspaceId) as { count: number }
    ).count;
    const documentChunkCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM document_chunks WHERE workspace_id = ?")
        .get(workspaceId) as { count: number }
    ).count;
    const processingSourceCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM sources WHERE workspace_id = ? AND status = 'processing'",
        )
        .get(workspaceId) as { count: number }
    ).count;
    return {
      workspaceId,
      sourceCount,
      documentChunkCount,
      processingSourceCount,
    };
  }

  searchContent(query: string, workspaceId?: string, sourceId?: string | string[]): SearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const match = `"${trimmed.replace(/"/g, '""')}"`;
    const conditions: string[] = ["content_search MATCH @query"];
    const values: Record<string, unknown> = { query: match };
    if (workspaceId) {
      conditions.push("workspace_id = @workspaceId");
      values.workspaceId = workspaceId;
    }
    if (typeof sourceId === "string" && sourceId) {
      conditions.push("source_id = @sourceId");
      values.sourceId = sourceId;
    } else if (Array.isArray(sourceId) && sourceId.length) {
      const placeholders = sourceId.map((_, index) => `@sourceId${index}`);
      placeholders.forEach((placeholder, index) => {
        values[`sourceId${index}`] = sourceId[index];
      });
      conditions.push(`source_id IN (${placeholders.join(", ")})`);
    }
    const rows = this.db
      .prepare(
        `
      SELECT entity_type, entity_id, workspace_id, source_id, media_id, job_id,
        start_seconds, end_seconds, content, bm25(content_search) AS rank
      FROM content_search
      WHERE ${conditions.join(" AND ")}
      ORDER BY rank ASC
      LIMIT 100
    `,
      )
      .all(values) as Array<any>;
    return rows.map((row) => ({
      entityType: row.entity_type,
      entityId: row.entity_id,
      workspaceId: row.workspace_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      mediaId: row.media_id ?? undefined,
      jobId: row.job_id ?? undefined,
      startSeconds: row.start_seconds == null ? undefined : Number(row.start_seconds),
      endSeconds: row.end_seconds == null ? undefined : Number(row.end_seconds),
      excerpt: String(row.content).slice(0, 500),
      rank: Number(row.rank),
    }));
  }

  createSourceCollection(collection: SourceCollection): SourceCollection {
    const now = collection.createdAt;
    this.db
      .prepare(
        `
      INSERT INTO source_collections (id, workspace_id, name, created_at, updated_at)
      VALUES (@id, @workspaceId, @name, @createdAt, @updatedAt)
    `,
      )
      .run({
        id: collection.id,
        workspaceId: collection.workspaceId,
        name: collection.name,
        createdAt: now,
        updatedAt: collection.updatedAt,
      });
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO source_collection_items (collection_id, source_id)
      VALUES (?, ?)
    `);
    for (const sourceId of collection.sourceIds) insert.run(collection.id, sourceId);
    return this.getSourceCollection(collection.id) ?? collection;
  }

  getSourceCollection(id: string): SourceCollection | undefined {
    const row = this.db.prepare("SELECT * FROM source_collections WHERE id = ?").get(id) as any;
    if (!row) return undefined;
    const items = this.db
      .prepare("SELECT source_id FROM source_collection_items WHERE collection_id = ?")
      .all(id) as Array<{ source_id: string }>;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      sourceIds: items.map((item) => item.source_id),
    };
  }

  listSourceCollections(workspaceId: string): SourceCollection[] {
    const rows = this.db
      .prepare("SELECT * FROM source_collections WHERE workspace_id = ? ORDER BY created_at DESC")
      .all(workspaceId) as Array<any>;
    return rows
      .map((row) => this.getSourceCollection(row.id))
      .filter((item): item is SourceCollection => Boolean(item));
  }

  createSourceTag(tag: SourceTag): SourceTag {
    this.db
      .prepare(
        `
      INSERT INTO source_tags (id, workspace_id, name, created_at)
      VALUES (@id, @workspaceId, @name, @createdAt)
    `,
      )
      .run({
        id: tag.id,
        workspaceId: tag.workspaceId,
        name: tag.name,
        createdAt: tag.createdAt,
      });
    return this.getSourceTag(tag.id) ?? tag;
  }

  getSourceTag(id: string): SourceTag | undefined {
    const row = this.db.prepare("SELECT * FROM source_tags WHERE id = ?").get(id) as any;
    return row
      ? {
          id: row.id,
          workspaceId: row.workspace_id,
          name: row.name,
          createdAt: row.created_at,
        }
      : undefined;
  }

  listSourceTags(workspaceId: string): SourceTag[] {
    const rows = this.db
      .prepare("SELECT * FROM source_tags WHERE workspace_id = ? ORDER BY name")
      .all(workspaceId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      createdAt: row.created_at,
    }));
  }

  tagSource(sourceId: string, tagId: string): void {
    this.db
      .prepare(
        `
      INSERT OR IGNORE INTO source_tag_assignments (source_id, tag_id)
      VALUES (?, ?)
    `,
      )
      .run(sourceId, tagId);
  }

  private mapSource(row: any): Source {
    const tags = this.db
      .prepare(
        `
      SELECT st.name
      FROM source_tags st
      JOIN source_tag_assignments sta ON sta.tag_id = st.id
      WHERE sta.source_id = ?
      ORDER BY st.name
    `,
      )
      .all(row.id) as Array<{ name: string }>;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      sourceType: row.source_type,
      mediaId: row.media_id ?? undefined,
      externalUri: row.external_uri ?? undefined,
      status: row.status,
      kind: row.source_type === "media" ? "media" : "document",
      mediaFileStatus: row.media_file_status ?? "available",
      mediaFileDeletedAt: row.media_file_deleted_at ?? undefined,
      tags: tags.map((tag) => tag.name),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapJob(row: any): Job {
    return {
      id: row.id,
      workspaceId: row.workspace_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      sourceIds: this.listJobSourceIds(row.id),
      mediaIds: this.listJobMediaIds(row.id),
      mediaId: row.media_id,
      ragMode: row.rag_mode === 1,
      ragTopK: row.rag_top_k ?? 8,
      status: row.status,
      goal: row.goal,
      outputFormat: row.output_format,
      provider: row.provider,
      progress: row.progress,
      error: row.error ?? undefined,
      stages: JSON.parse(row.stages),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapTranscriptionChunk(row: any): TranscriptionChunk {
    let segments: TranscriptSegment[] = [];
    try {
      const parsed = JSON.parse(row.segments_json) as unknown;
      if (Array.isArray(parsed)) segments = parsed as TranscriptSegment[];
    } catch {
      segments = [];
    }
    return {
      id: row.id,
      mediaId: row.media_id,
      chunkIndex: row.chunk_index,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      status: row.status,
      inputHash: row.input_hash,
      outputHash: row.output_hash ?? undefined,
      provider: row.provider,
      modelVersion: row.model_version,
      progress: row.progress,
      segments,
      error: row.error ?? undefined,
      retryable: row.retryable === 1,
    };
  }

  private mapNormalizedDocument(row: any): NormalizedDocument {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      sourceId: row.source_id,
      name: row.name,
      sourceType: row.source_type,
      sha256: row.sha256,
      path: row.path ?? undefined,
      mimeType: row.mime_type ?? undefined,
      charLength: row.char_length ?? undefined,
      pageCount: row.page_count ?? undefined,
      durationSeconds: row.duration_seconds ?? undefined,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapNormalizedChunk(row: any): NormalizedChunk {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      sourceId: row.source_id,
      documentId: row.document_id,
      chunkIndex: row.chunk_index,
      content: row.content,
      contentHash: row.content_hash,
      offsetStart: row.offset_start,
      offsetEnd: row.offset_end,
      pageStart: row.page_start ?? undefined,
      pageEnd: row.page_end ?? undefined,
      startSeconds: row.start_seconds ?? undefined,
      endSeconds: row.end_seconds ?? undefined,
      createdAt: row.created_at,
    };
  }

  private mapIngestStage(row: any): IngestStage {
    let error: IngestStage["error"];
    if (row.error_json) {
      try {
        error = JSON.parse(row.error_json) as IngestStage["error"];
      } catch {
        error = {
          code: "INVALID_STAGE_ERROR",
          message: "Persisted stage error could not be parsed",
          retryable: false,
        };
      }
    }
    return {
      id: row.id,
      documentId: row.document_id,
      workspaceId: row.workspace_id,
      stageName: row.stage_name,
      status: row.status,
      inputHash: row.input_hash,
      outputHash: row.output_hash ?? undefined,
      provider: row.provider,
      modelVersion: row.model_version,
      progress: row.progress,
      error,
      retryable: row.retryable === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
