import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Evidence,
  Job,
  Media,
  OutputArtifact,
  OutputFormat,
  SearchResult,
  SearchResultKind,
  Source,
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
      CREATE TABLE IF NOT EXISTS output_artifacts (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        format TEXT NOT NULL,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(job_id) REFERENCES jobs(id)
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        media_id TEXT,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY(media_id) REFERENCES media(id)
      );
      CREATE TABLE IF NOT EXISTS source_tags (
        source_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        PRIMARY KEY(source_id, tag),
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sources_workspace ON sources(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_source_tags_tag ON source_tags(tag);
      CREATE VIRTUAL TABLE IF NOT EXISTS workspace_search USING fts5(
        document_type,
        workspace_id UNINDEXED,
        source_id UNINDEXED,
        media_id UNINDEXED,
        job_id UNINDEXED,
        start_seconds UNINDEXED,
        end_seconds UNINDEXED,
        text,
        tokenize='unicode61'
      );
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    this.ensureColumn("transcript_segments", "job_id", "TEXT");
    this.ensureColumn("evidence", "job_id", "TEXT");
    this.ensureColumn("jobs", "workspace_id", "TEXT");
    this.applyMigrations();
  }

  private applyMigrations(): void {
    const migration = CORE_MIGRATIONS.find((item) => item.version === 4);
    if (!migration) return;
    const applied = this.db.prepare(
      "SELECT 1 FROM schema_migrations WHERE version = ?",
    ).get(migration.version);
    if (applied) return;
    const transaction = this.db.transaction(() => {
      this.db.exec(migration.sql);
      this.db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      ).run(migration.version, migration.name, new Date().toISOString());
    });
    transaction();
  }

  private ensureColumn(table: string, column: string, type: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  addMedia(media: Media): void {
    this.db.prepare(`
      INSERT INTO media (id, original_name, path, sha256, duration_seconds, content_type, created_at)
      VALUES (@id, @originalName, @path, @sha256, @durationSeconds, @contentType, @createdAt)
    `).run({
      id: media.id,
      originalName: media.originalName,
      path: media.path,
      sha256: media.sha256,
      durationSeconds: media.durationSeconds ?? null,
      contentType: media.contentType ?? null,
      createdAt: media.createdAt,
    });
  }

  listMedia(): Media[] {
    const rows = this.db.prepare("SELECT * FROM media ORDER BY created_at DESC").all() as Array<any>;
    return rows.map((row) => ({
      id: row.id,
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
      originalName: row.original_name,
      path: row.path,
      sha256: row.sha256,
      durationSeconds: row.duration_seconds ?? undefined,
      contentType: row.content_type ?? undefined,
      createdAt: row.created_at,
    };
  }

  ensureDefaultWorkspace(): Workspace {
    const existing = this.db.prepare(
      "SELECT * FROM workspaces ORDER BY created_at LIMIT 1",
    ).get() as any;
    if (existing) return this.mapWorkspace(existing);
    const now = new Date().toISOString();
    const workspace: Workspace = {
      id: "workspace-default",
      name: "Personal Workspace",
      description: "Default workspace for local media",
      createdAt: now,
      updatedAt: now,
    };
    this.addWorkspace(workspace);
    return workspace;
  }

  addWorkspace(workspace: Workspace): void {
    this.db.prepare(`
      INSERT INTO workspaces (id, name, description, created_at, updated_at)
      VALUES (@id, @name, @description, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        updated_at = excluded.updated_at
    `).run({
      id: workspace.id,
      name: workspace.name,
      description: workspace.description ?? null,
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
    });
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) as any;
    return row ? this.mapWorkspace(row) : undefined;
  }

  listWorkspaces(): Workspace[] {
    const rows = this.db.prepare(
      "SELECT * FROM workspaces ORDER BY created_at DESC",
    ).all() as Array<any>;
    return rows.map((row) => this.mapWorkspace(row));
  }

  addSource(source: Source): void {
    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO sources (id, workspace_id, media_id, name, kind, created_at, updated_at)
        VALUES (@id, @workspaceId, @mediaId, @name, @kind, @createdAt, @updatedAt)
        ON CONFLICT(id) DO UPDATE SET
          workspace_id = excluded.workspace_id,
          media_id = excluded.media_id,
          name = excluded.name,
          kind = excluded.kind,
          updated_at = excluded.updated_at
      `).run({
        id: source.id,
        workspaceId: source.workspaceId,
        mediaId: source.mediaId ?? null,
        name: source.name,
        kind: source.kind,
        createdAt: source.createdAt,
        updatedAt: source.updatedAt,
      });
      this.db.prepare("DELETE FROM source_tags WHERE source_id = ?").run(source.id);
      const insertTag = this.db.prepare(
        "INSERT OR IGNORE INTO source_tags (source_id, tag) VALUES (?, ?)",
      );
      for (const tag of source.tags) insertTag.run(source.id, tag);
    });
    transaction();
  }

  listSources(workspaceId?: string): Source[] {
    const rows = workspaceId
      ? this.db.prepare("SELECT * FROM sources WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId) as Array<any>
      : this.db.prepare("SELECT * FROM sources ORDER BY created_at DESC").all() as Array<any>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      mediaId: row.media_id ?? undefined,
      name: row.name,
      kind: row.kind,
      tags: this.listSourceTags(row.id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  private listSourceTags(sourceId: string): string[] {
    const rows = this.db.prepare(
      "SELECT tag FROM source_tags WHERE source_id = ? ORDER BY tag",
    ).all(sourceId) as Array<{ tag: string }>;
    return rows.map((row) => row.tag);
  }

  search(query: string, workspaceId?: string): SearchResult[] {
    const term = query.trim();
    if (!term) return [];
    const escaped = term.replace(/"/g, '""');
    const rows = workspaceId
      ? this.db.prepare(`
          SELECT document_type, workspace_id, source_id, media_id, job_id,
                 start_seconds, end_seconds, text
          FROM workspace_search
          WHERE workspace_id = ? AND workspace_search MATCH ?
          LIMIT 100
        `).all(workspaceId, `"${escaped}"`) as Array<any>
      : this.db.prepare(`
          SELECT document_type, workspace_id, source_id, media_id, job_id,
                 start_seconds, end_seconds, text
          FROM workspace_search
          WHERE workspace_search MATCH ?
          LIMIT 100
        `).all(`"${escaped}"`) as Array<any>;
    return rows.map((row, index) => this.mapSearchResult(row, index));
  }

  private mapSearchResult(row: any, index: number): SearchResult {
    const kind = row.document_type as SearchResultKind;
    const start = row.start_seconds == null ? undefined : Number(row.start_seconds);
    const end = row.end_seconds == null ? undefined : Number(row.end_seconds);
    const timestampUrl = typeof start === "number"
      ? `/media/${row.media_id}/file?t=${start}`
      : undefined;
    return {
      id: `${kind}:${row.media_id}:${row.job_id ?? "none"}:${index}`,
      kind,
      workspaceId: row.workspace_id ?? undefined,
      sourceId: row.source_id ?? undefined,
      mediaId: row.media_id,
      jobId: row.job_id ?? undefined,
      startSeconds: start,
      endSeconds: end,
      text: row.text,
      timestampUrl,
    };
  }

  private mapWorkspace(row: any): Workspace {
    return {
      id: row.id,
      name: row.name,
      description: row.description ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  addJob(job: Job): void {
    this.db.prepare(`
      INSERT INTO jobs
      (id, media_id, workspace_id, status, goal, output_format, provider, progress, error, stages, created_at, updated_at)
      VALUES (@id, @mediaId, @workspaceId, @status, @goal, @outputFormat, @provider, @progress, @error, @stages, @createdAt, @updatedAt)
    `).run({
      id: job.id,
      mediaId: job.mediaId,
      workspaceId: job.workspaceId ?? null,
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
    const result = this.db.prepare(`
      UPDATE jobs
      SET status = 'running', progress = 0.05, updated_at = @updatedAt
      WHERE id = @id AND status = 'queued'
    `).run({ id, updatedAt: new Date().toISOString() });
    return result.changes === 1;
  }

  cancelJob(id: string, reason: string): Job | undefined {
    const result = this.db.prepare(`
      UPDATE jobs
      SET status = 'cancelled', error = @reason, updated_at = @updatedAt
      WHERE id = @id AND status IN ('queued', 'running')
    `).run({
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
        this.db.prepare("DELETE FROM workspace_search WHERE job_id = ?").run(jobId);
      } else if (mediaId) {
        this.db.prepare("DELETE FROM transcript_segments WHERE media_id = ?").run(mediaId);
        this.db.prepare("DELETE FROM workspace_search WHERE media_id = ?").run(mediaId);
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
        this.indexSearchDocument({
          kind: "transcript",
          mediaId: segment.mediaId,
          jobId: segment.jobId ?? jobId,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          text: segment.text,
        });
      }
    });
    transaction();
  }

  saveTranscriptionChunk(chunk: TranscriptionChunk): void {
    this.db.prepare(`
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
    `).run({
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

  getTranscriptionChunk(
    mediaId: string,
    chunkIndex: number,
  ): TranscriptionChunk | undefined {
    const row = this.db.prepare(
      "SELECT * FROM transcription_chunks WHERE media_id = ? AND chunk_index = ?",
    ).get(mediaId, chunkIndex) as any;
    return row ? this.mapTranscriptionChunk(row) : undefined;
  }

  listTranscriptionChunks(mediaId: string): TranscriptionChunk[] {
    const rows = this.db.prepare(
      "SELECT * FROM transcription_chunks WHERE media_id = ? ORDER BY chunk_index",
    ).all(mediaId) as Array<any>;
    return rows.map((row) => this.mapTranscriptionChunk(row));
  }

  listSegments(mediaId: string): TranscriptSegment[] {
    const rows = this.db.prepare(
      "SELECT * FROM transcript_segments WHERE media_id = ? ORDER BY start_seconds",
    ).all(mediaId) as Array<any>;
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
    const rows = this.db.prepare(
      "SELECT * FROM transcript_segments WHERE job_id = ? ORDER BY start_seconds",
    ).all(jobId) as Array<any>;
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
      for (const item of items) insert.run({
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
    const rows = this.db.prepare(
      "SELECT * FROM evidence WHERE media_id = ? ORDER BY start_seconds",
    ).all(mediaId) as Array<any>;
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
    const rows = this.db.prepare(
      "SELECT * FROM evidence WHERE job_id = ? ORDER BY start_seconds",
    ).all(jobId) as Array<any>;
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
    this.db.prepare(`
      INSERT INTO output_artifacts (id, job_id, format, content_json, created_at)
      VALUES (@id, @jobId, @format, @contentJson, @createdAt)
    `).run({
      id: output.id,
      jobId: output.jobId,
      format: output.format,
      contentJson: JSON.stringify(output.contentJson),
      createdAt: output.createdAt,
    });
    const job = this.getJob(output.jobId);
    if (job) {
      this.indexSearchDocument({
        kind: "output",
        mediaId: job.mediaId,
        jobId: job.id,
        text: JSON.stringify(output.contentJson),
      });
    }
  }

  completeJob(
    id: string,
    output: OutputArtifact,
    stages: Job["stages"],
  ): OutputArtifact | undefined {
    const transaction = this.db.transaction(() => {
      const update = this.db.prepare(`
        UPDATE jobs
        SET status = 'completed', progress = 1, stages = @stages, updated_at = @updatedAt
        WHERE id = @id AND status = 'running'
      `).run({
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
    const row = this.db.prepare(
      "SELECT * FROM output_artifacts WHERE job_id = ?",
    ).get(jobId) as any;
    if (!row) return undefined;
    return {
      id: row.id,
      jobId: row.job_id,
      format: row.format as OutputFormat,
      contentJson: JSON.parse(row.content_json),
      createdAt: row.created_at,
    };
  }

  private indexSearchDocument(input: {
    kind: SearchResultKind;
    mediaId: string;
    jobId?: string;
    startSeconds?: number;
    endSeconds?: number;
    text: string;
  }): void {
    const job = input.jobId ? this.getJob(input.jobId) : undefined;
    const source = this.db.prepare(
      "SELECT id, workspace_id FROM sources WHERE media_id = ? ORDER BY created_at DESC LIMIT 1",
    ).get(input.mediaId) as { id: string; workspace_id: string } | undefined;
    this.db.prepare(`
      INSERT INTO workspace_search
      (document_type, workspace_id, source_id, media_id, job_id,
       start_seconds, end_seconds, text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.kind,
      job?.workspaceId ?? source?.workspace_id ?? null,
      source?.id ?? null,
      input.mediaId,
      input.jobId ?? null,
      input.startSeconds ?? null,
      input.endSeconds ?? null,
      input.text,
    );
  }

  private mapJob(row: any): Job {
    return {
      id: row.id,
      mediaId: row.media_id,
      workspaceId: row.workspace_id ?? undefined,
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
