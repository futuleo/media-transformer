import Database from "better-sqlite3";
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

  private applyMigrations(): void {
    const applied = new Set(
      (
        this.db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>
      ).map((row) => row.version),
    );

    const insertMigration = this.db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    );
    for (const migration of CORE_MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      const transaction = this.db.transaction(() => {
        if (migration.version === 2) {
          const columns = new Set(
            (
              this.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>
            ).map((row) => row.name),
          );
          const additions: Array<[string, string]> = [
            ["provider_version", "TEXT"],
            ["model_version", "TEXT"],
            ["input_hash", "TEXT"],
            ["output_hash", "TEXT"],
            ["retry_attempt", "INTEGER NOT NULL DEFAULT 0"],
            ["max_retry_attempts", "INTEGER NOT NULL DEFAULT 3"],
          ];
          for (const [name, type] of additions) {
            if (!columns.has(name)) {
              this.db.exec(`ALTER TABLE jobs ADD COLUMN ${name} ${type}`);
            }
          }
        } else if (migration.version === 3) {
          const columns = new Set(
            (this.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>).map((row) => row.name),
          );
          if (!columns.has("execution_token")) {
            this.db.exec("ALTER TABLE jobs ADD COLUMN execution_token TEXT");
          }
          this.db.exec(`
            DELETE FROM output_artifacts
            WHERE rowid NOT IN (
              SELECT kept.rowid
              FROM (
                SELECT rowid, job_id,
                  ROW_NUMBER() OVER (
                    PARTITION BY job_id
                    ORDER BY created_at DESC, rowid DESC
                  ) AS rn
                FROM output_artifacts
              ) AS kept
              WHERE kept.rn = 1
            )
          `);
          this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_output_job_unique ON output_artifacts(job_id)");
        } else {
          this.db.exec(migration.sql);
        }
        insertMigration.run(migration.version, migration.name, new Date().toISOString());
      });
      transaction();
    }
  }

  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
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
    this.applyMigrations();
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
    this.db.prepare(`
      INSERT INTO jobs
      (id, media_id, status, goal, output_format, provider, provider_version, model_version,
       input_hash, output_hash, progress, error, stages, retry_attempt, max_retry_attempts,
       execution_token, created_at, updated_at)
      VALUES (@id, @mediaId, @status, @goal, @outputFormat, @provider, @providerVersion, @modelVersion,
       @inputHash, @outputHash, @progress, @error, @stages, @retryAttempt, @maxRetryAttempts,
       @executionToken, @createdAt, @updatedAt)
    `).run({
      id: job.id,
      mediaId: job.mediaId,
      status: job.status,
      goal: job.goal,
      outputFormat: job.outputFormat,
      provider: job.provider,
      providerVersion: job.providerVersion ?? null,
      modelVersion: job.modelVersion ?? null,
      inputHash: job.inputHash ?? null,
      outputHash: job.outputHash ?? null,
      progress: job.progress,
      error: job.error === undefined ? null : JSON.stringify(job.error),
      stages: JSON.stringify(job.stages),
      retryAttempt: job.retryAttempt ?? 0,
      maxRetryAttempts: job.maxRetryAttempts ?? 3,
      executionToken: job.executionToken ?? null,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    });
  }

  updateJob(
    id: string,
    update: Partial<Pick<Job,
      "status" | "progress" | "error" | "stages" | "providerVersion" | "modelVersion" |
      "inputHash" | "outputHash" | "retryAttempt" | "maxRetryAttempts" | "executionToken"
    >>,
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
      values.error = typeof update.error === "string"
        ? update.error
        : JSON.stringify(update.error);
    }
    if (update.stages !== undefined) {
      fields.push("stages = @stages");
      values.stages = JSON.stringify(update.stages);
    }
    if (update.providerVersion !== undefined) {
      fields.push("provider_version = @providerVersion");
      values.providerVersion = update.providerVersion;
    }
    if (update.modelVersion !== undefined) {
      fields.push("model_version = @modelVersion");
      values.modelVersion = update.modelVersion;
    }
    if (update.inputHash !== undefined) {
      fields.push("input_hash = @inputHash");
      values.inputHash = update.inputHash;
    }
    if (update.outputHash !== undefined) {
      fields.push("output_hash = @outputHash");
      values.outputHash = update.outputHash;
    }
    if (update.retryAttempt !== undefined) {
      fields.push("retry_attempt = @retryAttempt");
      values.retryAttempt = update.retryAttempt;
    }
    if (update.maxRetryAttempts !== undefined) {
      fields.push("max_retry_attempts = @maxRetryAttempts");
      values.maxRetryAttempts = update.maxRetryAttempts;
    }
    if (update.executionToken !== undefined) {
      fields.push("execution_token = @executionToken");
      values.executionToken = update.executionToken;
    }
    fields.push("updated_at = @updatedAt");
    values.updatedAt = new Date().toISOString();
    this.db.prepare(`UPDATE jobs SET ${fields.join(", ")} WHERE id = @id`).run(values);
  }

  claimJob(id: string, executionToken: string): boolean {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE jobs
      SET status = 'running', execution_token = @executionToken,
          progress = 0.05, updated_at = @now
      WHERE id = @id
        AND (
          status = 'queued'
          OR status = 'running'
          OR (
            status = 'failed'
            AND retry_attempt < max_retry_attempts
          )
        )
    `).run({ id, executionToken, now });
    return result.changes === 1;
  }

  isExecutionCurrent(id: string, executionToken: string): boolean {
    const row = this.db.prepare(
      "SELECT status, execution_token FROM jobs WHERE id = ?",
    ).get(id) as { status: string; execution_token: string | null } | undefined;
    return Boolean(row && row.status !== "cancelled" && row.execution_token === executionToken);
  }

  updateJobIfExecution(
    id: string,
    executionToken: string,
    update: Partial<Pick<Job,
      "status" | "progress" | "error" | "stages" | "providerVersion" | "modelVersion" |
      "inputHash" | "outputHash" | "retryAttempt" | "maxRetryAttempts"
    >>,
  ): boolean {
    const fields: string[] = [];
    const values: Record<string, unknown> = { id, executionToken };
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
      values.error = typeof update.error === "string" ? update.error : JSON.stringify(update.error);
    }
    if (update.stages !== undefined) {
      fields.push("stages = @stages");
      values.stages = JSON.stringify(update.stages);
    }
    if (update.providerVersion !== undefined) {
      fields.push("provider_version = @providerVersion");
      values.providerVersion = update.providerVersion;
    }
    if (update.modelVersion !== undefined) {
      fields.push("model_version = @modelVersion");
      values.modelVersion = update.modelVersion;
    }
    if (update.inputHash !== undefined) {
      fields.push("input_hash = @inputHash");
      values.inputHash = update.inputHash;
    }
    if (update.outputHash !== undefined) {
      fields.push("output_hash = @outputHash");
      values.outputHash = update.outputHash;
    }
    if (update.retryAttempt !== undefined) {
      fields.push("retry_attempt = @retryAttempt");
      values.retryAttempt = update.retryAttempt;
    }
    if (update.maxRetryAttempts !== undefined) {
      fields.push("max_retry_attempts = @maxRetryAttempts");
      values.maxRetryAttempts = update.maxRetryAttempts;
    }
    fields.push("updated_at = @updatedAt");
    values.updatedAt = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE jobs SET ${fields.join(", ")}
      WHERE id = @id AND execution_token = @executionToken
        AND status <> 'cancelled'
    `).run(values);
    return result.changes === 1;
  }

  cancelJob(id: string): void {
    const now = new Date().toISOString();
    this.db.prepare(
      "UPDATE jobs SET status = 'cancelled', updated_at = @now WHERE id = @id",
    ).run({ id, now });
  }

  completeJobAtomically(
    id: string,
    executionToken: string,
    output: OutputArtifact,
    stages: Job["stages"],
    outputHash: string,
  ): boolean {
    const transaction = this.db.transaction(() => {
      const row = this.db.prepare(
        "SELECT status, execution_token FROM jobs WHERE id = ?",
      ).get(id) as { status: string; execution_token: string | null } | undefined;
      if (!row || row.status === "cancelled" || row.execution_token !== executionToken) {
        return false;
      }
      const now = new Date().toISOString();
      const completed = this.db.prepare(`
        UPDATE jobs
        SET status = 'completed', progress = 1, output_hash = @outputHash,
            stages = @stages, updated_at = @now
        WHERE id = @id AND execution_token = @executionToken
          AND status <> 'cancelled'
      `).run({
        id,
        executionToken,
        outputHash,
        stages: JSON.stringify(stages),
        now,
      });
      if (completed.changes !== 1) return false;
      this.db.prepare("DELETE FROM output_artifacts WHERE job_id = @jobId").run({
        jobId: output.jobId,
      });
      this.db.prepare(`
        INSERT INTO output_artifacts
        (id, job_id, format, content_json, created_at)
        VALUES (@id, @jobId, @format, @contentJson, @createdAt)
      `).run({
        id: output.id,
        jobId: output.jobId,
        format: output.format,
        contentJson: JSON.stringify(output.contentJson),
        createdAt: output.createdAt,
      });
      return true;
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
    if (segments.length === 0) {
      throw new Error("replaceSegments requires at least one segment");
    }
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
    this.db.prepare(`
      INSERT OR IGNORE INTO output_artifacts (id, job_id, format, content_json, created_at)
      VALUES (@id, @jobId, @format, @contentJson, @createdAt)
    `).run({
      id: output.id,
      jobId: output.jobId,
      format: output.format,
      contentJson: JSON.stringify(output.contentJson),
      createdAt: output.createdAt,
    });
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

  private mapJob(row: any): Job {
    let parsedError: Job["error"];
    if (row.error) {
      try {
        parsedError = JSON.parse(row.error);
      } catch {
        parsedError = row.error;
      }
    }
    return {
      id: row.id,
      mediaId: row.media_id,
      status: row.status,
      goal: row.goal,
      outputFormat: row.output_format,
      provider: row.provider,
      providerVersion: row.provider_version ?? undefined,
      modelVersion: row.model_version ?? undefined,
      inputHash: row.input_hash ?? undefined,
      outputHash: row.output_hash ?? undefined,
      progress: row.progress,
      error: parsedError,
      stages: JSON.parse(row.stages),
      retryAttempt: row.retry_attempt ?? 0,
      maxRetryAttempts: row.max_retry_attempts ?? 3,
      executionToken: row.execution_token ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
