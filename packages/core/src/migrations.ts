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
  {
    version: 4,
    name: "workspaces_sources_collections_tags_and_search",
    sql: `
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
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        media_id TEXT,
        external_uri TEXT,
        status TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(media_id) REFERENCES media(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS source_collections (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS source_collection_items (
        collection_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        PRIMARY KEY(collection_id, source_id),
        FOREIGN KEY(collection_id) REFERENCES source_collections(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS source_tags (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(workspace_id, name),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS source_tag_assignments (
        source_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY(source_id, tag_id),
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(tag_id) REFERENCES source_tags(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sources_workspace ON sources(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_media_workspace ON media(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_workspace ON jobs(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_source_collection_items_source ON source_collection_items(source_id);
      CREATE INDEX IF NOT EXISTS idx_source_tag_assignments_tag ON source_tag_assignments(tag_id);
      CREATE VIRTUAL TABLE IF NOT EXISTS content_search USING fts5(
        entity_type,
        entity_id UNINDEXED,
        workspace_id UNINDEXED,
        source_id UNINDEXED,
        media_id UNINDEXED,
        job_id UNINDEXED,
        start_seconds UNINDEXED,
        end_seconds UNINDEXED,
        content
      );
    `,
  },
  {
    version: 5,
    name: "document_chunks_and_rag_evidence",
    sql: `
      CREATE TABLE IF NOT EXISTS document_chunks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        media_id TEXT,
        page_number INTEGER,
        char_start INTEGER NOT NULL,
        char_end INTEGER NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(media_id) REFERENCES media(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_document_chunks_workspace ON document_chunks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_document_chunks_source ON document_chunks(source_id);
    `,
  },
];
