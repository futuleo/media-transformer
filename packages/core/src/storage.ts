import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Evidence,
  Job,
  Media,
  OutputArtifact,
  OutputFormat,
  SearchResult,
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
    `);
  }

  addMedia(media: Media): void {
    this.db
      .prepare(
        `
      INSERT INTO media (
        id, workspace_id, source_id, original_name, path, sha256,
        duration_seconds, content_type, created_at
      )
      VALUES (
        @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
        @durationSeconds, @contentType, @createdAt
      )
    `,
      )
      .run({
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
          duration_seconds, content_type, created_at
        )
        VALUES (
          @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
          @durationSeconds, @contentType, @createdAt
        )
      `,
        )
        .run({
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

  addDocumentImport(media: Media, source: Source, extraction: SourceExtractionResult): void {
    const transaction = this.db.transaction(() => {
      this.db
        .prepare(
          `
        INSERT INTO media (
          id, workspace_id, source_id, original_name, path, sha256,
          duration_seconds, content_type, created_at
        )
        VALUES (
          @id, @workspaceId, @sourceId, @originalName, @path, @sha256,
          @durationSeconds, @contentType, @createdAt
        )
      `,
        )
        .run({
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
      const insertChunk = this.db.prepare(`
        INSERT INTO source_chunks (
          id, source_id, workspace_id, source_type, text,
          start_offset, end_offset, page_start, page_end, sha256
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const chunk of extraction.chunks) {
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
      createdAt: row.created_at,
    };
  }

  addJob(job: Job): void {
    this.db
      .prepare(
        `
      INSERT INTO jobs
      (id, workspace_id, source_id, media_id, status, goal, output_format, provider,
       progress, error, stages, created_at, updated_at)
      VALUES (
        @id, @workspaceId, @sourceId, @mediaId, @status, @goal, @outputFormat,
        @provider, @progress, @error, @stages, @createdAt, @updatedAt
      )
    `,
      )
      .run({
        id: job.id,
        workspaceId: job.workspaceId ?? null,
        sourceId: job.sourceId ?? null,
        mediaId: job.mediaId,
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
        (id, media_id, job_id, start_seconds, end_seconds, excerpt, confidence)
        VALUES (@id, @mediaId, @jobId, @startSeconds, @endSeconds, @excerpt, @confidence)
      `);
      for (const item of items)
        insert.run({
          id: item.id,
          mediaId: item.mediaId,
          jobId: item.jobId ?? jobId ?? null,
          startSeconds: item.startSeconds,
          endSeconds: item.endSeconds,
          excerpt: item.excerpt,
          confidence: item.confidence,
        });
    });
    transaction();
  }

  listEvidence(mediaId: string): Evidence[] {
    const rows = this.db
      .prepare("SELECT * FROM evidence WHERE media_id = ? ORDER BY start_seconds")
      .all(mediaId) as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      mediaId: row.media_id,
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
      jobId: row.job_id ?? undefined,
      startSeconds: row.start_seconds,
      endSeconds: row.end_seconds,
      excerpt: row.excerpt,
      confidence: row.confidence,
    }));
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
      if (jobIds.length) {
        const placeholders = jobIds.map(() => "?").join(",");
        this.db
          .prepare(`DELETE FROM output_artifacts WHERE job_id IN (${placeholders})`)
          .run(...jobIds);
        this.db.prepare(`DELETE FROM jobs WHERE id IN (${placeholders})`).run(...jobIds);
      }
      if (mediaIds.length) {
        const placeholders = mediaIds.map(() => "?").join(",");
        this.db
          .prepare(`DELETE FROM evidence WHERE media_id IN (${placeholders})`)
          .run(...mediaIds);
        this.db
          .prepare(`DELETE FROM transcript_segments WHERE media_id IN (${placeholders})`)
          .run(...mediaIds);
        this.db
          .prepare(`DELETE FROM transcription_chunks WHERE media_id IN (${placeholders})`)
          .run(...mediaIds);
        this.db.prepare(`DELETE FROM media WHERE id IN (${placeholders})`).run(...mediaIds);
      }
      this.db.prepare("DELETE FROM content_search WHERE workspace_id = ?").run(id);
      this.db.prepare("DELETE FROM source_chunks WHERE workspace_id = ?").run(id);
      this.db.prepare("DELETE FROM sources WHERE workspace_id = ?").run(id);
      return this.db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
    })();
    if (result.changes > 0) {
      for (const item of media) {
        try {
          unlinkSync(item.path);
        } catch {
          // The media row is authoritative; a missing file is already cleaned up.
        }
      }
    }
    return result.changes > 0;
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
    const result = this.db.transaction(() => {
      this.db.prepare("DELETE FROM output_artifacts WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM evidence WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM transcript_segments WHERE job_id = ?").run(id);
      this.db.prepare("DELETE FROM content_search WHERE job_id = ?").run(id);
      return this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    })();
    return result.changes > 0;
  }

  deleteSource(id: string): boolean {
    const result = this.db.transaction(() => {
      const affectedMediaIds = (
        this.db
          .prepare(
            `
          SELECT id AS media_id FROM media WHERE source_id = ?
          UNION
          SELECT media_id AS media_id FROM jobs WHERE source_id = ?
        `,
          )
          .all(id, id) as Array<{ media_id: string }>
      ).map((row) => row.media_id);
      this.db.prepare("UPDATE media SET source_id = NULL WHERE source_id = ?").run(id);
      this.db.prepare("UPDATE jobs SET source_id = NULL WHERE source_id = ?").run(id);
      this.db.prepare("DELETE FROM source_chunks WHERE source_id = ?").run(id);
      this.db.prepare("DELETE FROM content_search WHERE source_id = ?").run(id);
      const deleted = this.db.prepare("DELETE FROM sources WHERE id = ?").run(id);
      for (const mediaId of affectedMediaIds) {
        if (mediaId) this.reindexMedia(mediaId);
      }
      return deleted;
    })();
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

  search(query: string, workspaceId?: string, sourceId?: string): SearchResult[] {
    return this.searchContent(query, workspaceId, sourceId).map((result) => {
      const kind = result.entityType;
      const startSeconds = result.startSeconds;
      return {
        ...result,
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
      SELECT 'document', sc.id, sc.workspace_id, sc.source_id,
        s.media_id, NULL, NULL, NULL, sc.text
      FROM source_chunks sc
      JOIN sources s ON s.id = sc.source_id
      WHERE sc.source_id = ?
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

  searchContent(query: string, workspaceId?: string, sourceId?: string): SearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const match = `"${trimmed.replace(/"/g, '""')}"`;
    const conditions: string[] = ["content_search MATCH @query"];
    const values: Record<string, unknown> = { query: match };
    if (workspaceId) {
      conditions.push("workspace_id = @workspaceId");
      values.workspaceId = workspaceId;
    }
    if (sourceId) {
      conditions.push("source_id = @sourceId");
      values.sourceId = sourceId;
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
      mediaId: row.media_id,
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
}
