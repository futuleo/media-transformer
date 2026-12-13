export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const CORE_MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "mvp_pipeline_metadata",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_jobs_media_id ON jobs(media_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON jobs(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_transcript_media_start ON transcript_segments(media_id, start_seconds);
      CREATE INDEX IF NOT EXISTS idx_evidence_media_start ON evidence(media_id, start_seconds);
      CREATE INDEX IF NOT EXISTS idx_output_job ON output_artifacts(job_id);
    `,
  },
  {
    version: 2,
    name: "provider_hash_retry_metadata",
    sql: `
      ALTER TABLE jobs ADD COLUMN provider_version TEXT;
      ALTER TABLE jobs ADD COLUMN model_version TEXT;
      ALTER TABLE jobs ADD COLUMN input_hash TEXT;
      ALTER TABLE jobs ADD COLUMN output_hash TEXT;
      ALTER TABLE jobs ADD COLUMN retry_attempt INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE jobs ADD COLUMN max_retry_attempts INTEGER NOT NULL DEFAULT 3;
    `,
  },
  {
    version: 3,
    name: "atomic_execution_and_unique_output",
    sql: `
      ALTER TABLE jobs ADD COLUMN execution_token TEXT;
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
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_output_job_unique ON output_artifacts(job_id);
    `,
  },
];
