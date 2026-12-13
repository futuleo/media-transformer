import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Evidence,
  Job,
  Media,
  OutputArtifact,
  OutputFormat,
  TranscriptSegment,
} from "./types.js";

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
      CREATE TABLE IF NOT EXISTS output_artifacts (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        format TEXT NOT NULL,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(job_id) REFERENCES jobs(id)
      );
    `);
    const jobColumns = this.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
    if (!jobColumns.some((column) => column.name === "execution_id")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN execution_id TEXT NOT NULL DEFAULT ''");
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

  addJob(job: Job): void {
    const executionId = job.executionId ?? randomUUID();
    this.db.prepare(`
      INSERT INTO jobs
      (id, media_id, status, goal, output_format, provider, progress, error, stages, execution_id, created_at, updated_at)
      VALUES (@id, @mediaId, @status, @goal, @outputFormat, @provider, @progress, @error, @stages, @executionId, @createdAt, @updatedAt)
    `).run({
      id: job.id,
      mediaId: job.mediaId,
      status: job.status,
      goal: job.goal,
      outputFormat: job.outputFormat,
      provider: job.provider,
      progress: job.progress,
      error: job.error ?? null,
      stages: JSON.stringify(job.stages),
      executionId,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    });
  }

  updateJob(
    id: string,
    update: Partial<Pick<Job, "status" | "progress" | "stages">> & { error?: string | null },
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
    if (Object.prototype.hasOwnProperty.call(update, "error")) {
      fields.push("error = @error");
      values.error = update.error ?? null;
    }
    if (update.stages !== undefined) {
      fields.push("stages = @stages");
      values.stages = JSON.stringify(update.stages);
    }
    fields.push("updated_at = @updatedAt");
    values.updatedAt = new Date().toISOString();
    this.db.prepare(`UPDATE jobs SET ${fields.join(", ")} WHERE id = @id`).run(values);
  }

  claimJobExecution(id: string, executionId: string): boolean {
    const result = this.db.prepare(`
      UPDATE jobs
      SET execution_id = @executionId,
          status = 'running',
          progress = CASE WHEN progress = 0 THEN 0.05 ELSE progress END,
          updated_at = @updatedAt
      WHERE id = @id
        AND (execution_id = '' OR execution_id = @executionId)
        AND status IN ('queued', 'running')
    `).run({
      id,
      executionId,
      updatedAt: new Date().toISOString(),
    });
    return result.changes === 1;
  }

  isJobExecutionCurrent(id: string, executionId: string): boolean {
    const row = this.db.prepare(
      "SELECT execution_id, status FROM jobs WHERE id = ?",
    ).get(id) as { execution_id: string; status: string } | undefined;
    return Boolean(row && row.execution_id === executionId && row.status !== "cancelled");
  }

  updateJobIfExecution(
    id: string,
    executionId: string,
    update: Partial<Pick<Job, "status" | "progress" | "stages">> & { error?: string | null },
  ): boolean {
    const transaction = this.db.transaction(() => {
      const row = this.db.prepare(
        "SELECT execution_id, status FROM jobs WHERE id = ?",
      ).get(id) as { execution_id: string; status: string } | undefined;
      if (!row || row.execution_id !== executionId || row.status === "cancelled") return false;
      this.updateJob(id, update);
      return true;
    });
    return transaction();
  }

  cancelJobIfExecution(id: string, executionId: string): boolean {
    const result = this.db.prepare(`
      UPDATE jobs
      SET status = 'cancelled', error = 'Cancelled by user', updated_at = @updatedAt
      WHERE id = @id
        AND execution_id = @executionId
        AND status IN ('queued', 'running')
    `).run({
      id,
      executionId,
      updatedAt: new Date().toISOString(),
    });
    return result.changes === 1;
  }

  retryJobWithNewExecution(id: string): string | undefined {
    const executionId = randomUUID();
    const transaction = this.db.transaction(() => {
      const job = this.getJob(id);
      if (!job || (job.status !== "failed" && job.status !== "cancelled")) return undefined;
      this.db.prepare(`
        UPDATE jobs
        SET status = 'queued',
            progress = 0,
            error = NULL,
            stages = @stages,
            execution_id = @executionId,
            updated_at = @updatedAt
        WHERE id = @id
      `).run({
        id,
        executionId,
        stages: JSON.stringify({ ingest: { status: "completed" } }),
        updatedAt: new Date().toISOString(),
      });
      this.db.prepare("DELETE FROM output_artifacts WHERE job_id = ?").run(id);
      return executionId;
    });
    return transaction();
  }

  getJob(id: string): Job | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as any;
    return row ? this.mapJob(row) : undefined;
  }

  listJobs(): Job[] {
    const rows = this.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as Array<any>;
    return rows.map((row) => this.mapJob(row));
  }

  replaceSegments(segments: TranscriptSegment[]): void {
    if (segments.length === 0) return;
    const mediaId = segments[0].mediaId;
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM transcript_segments WHERE media_id = ?").run(mediaId);
      const insert = this.db.prepare(`
        INSERT INTO transcript_segments
        (id, media_id, start_seconds, end_seconds, text, speaker)
        VALUES (@id, @mediaId, @startSeconds, @endSeconds, @text, @speaker)
      `);
      for (const segment of segments) {
        insert.run({
          id: segment.id,
          mediaId: segment.mediaId,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          text: segment.text,
          speaker: segment.speaker ?? null,
        });
      }
    });
    transaction();
  }

  replaceSegmentsIfExecution(jobId: string, executionId: string, segments: TranscriptSegment[]): boolean {
    const transaction = this.db.transaction(() => {
      if (!this.isJobExecutionCurrent(jobId, executionId)) return false;
      this.replaceSegments(segments);
      return true;
    });
    return transaction();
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
    }));
  }

  replaceEvidence(items: Evidence[]): void {
    if (items.length === 0) return;
    const mediaId = items[0].mediaId;
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM evidence WHERE media_id = ?").run(mediaId);
      const insert = this.db.prepare(`
        INSERT INTO evidence
        (id, media_id, start_seconds, end_seconds, excerpt, confidence)
        VALUES (@id, @mediaId, @startSeconds, @endSeconds, @excerpt, @confidence)
      `);
      for (const item of items) insert.run({
        id: item.id,
        mediaId: item.mediaId,
        startSeconds: item.startSeconds,
        endSeconds: item.endSeconds,
        excerpt: item.excerpt,
        confidence: item.confidence,
      });
    });
    transaction();
  }

  replaceEvidenceIfExecution(jobId: string, executionId: string, items: Evidence[]): boolean {
    const transaction = this.db.transaction(() => {
      if (!this.isJobExecutionCurrent(jobId, executionId)) return false;
      this.replaceEvidence(items);
      return true;
    });
    return transaction();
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
    }));
  }

  addOutput(output: OutputArtifact): void {
    const transaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM output_artifacts WHERE job_id = ?").run(output.jobId);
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
    });
    transaction();
  }

  completeJobIfExecution(
    jobId: string,
    executionId: string,
    output: OutputArtifact,
    stages: Job["stages"],
  ): boolean {
    const transaction = this.db.transaction(() => {
      if (!this.isJobExecutionCurrent(jobId, executionId)) return false;
      this.addOutput(output);
      this.updateJob(jobId, {
        status: "completed",
        progress: 1,
        stages,
      });
      return true;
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

  clearOutput(jobId: string): void {
    this.db.prepare("DELETE FROM output_artifacts WHERE job_id = ?").run(jobId);
  }

  private mapJob(row: any): Job {
    return {
      id: row.id,
      executionId: row.execution_id || undefined,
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
}
