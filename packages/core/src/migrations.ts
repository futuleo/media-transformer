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
    name: "workspace_normalized_documents_chunks_retrieval",
    sql: `
      ALTER TABLE jobs ADD COLUMN rag_mode INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE jobs ADD COLUMN rag_top_k INTEGER NOT NULL DEFAULT 8;

      CREATE TABLE IF NOT EXISTS normalized_documents (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        path TEXT,
        mime_type TEXT,
        char_length INTEGER,
        page_count INTEGER,
        duration_seconds REAL,
        status TEXT NOT NULL DEFAULT 'queued',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS normalized_chunks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        offset_start INTEGER NOT NULL,
        offset_end INTEGER NOT NULL,
        page_start INTEGER,
        page_end INTEGER,
        start_seconds REAL,
        end_seconds REAL,
        created_at TEXT NOT NULL,
        UNIQUE(document_id, chunk_index),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS ingest_stages (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        stage_name TEXT NOT NULL,
        status TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        output_hash TEXT,
        provider TEXT NOT NULL,
        model_version TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        error_json TEXT,
        retryable INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(document_id, stage_name),
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS rag_evidence (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        chunk_id TEXT NOT NULL,
        job_id TEXT,
        offset_start INTEGER NOT NULL,
        offset_end INTEGER NOT NULL,
        page_start INTEGER,
        page_end INTEGER,
        start_seconds REAL,
        end_seconds REAL,
        excerpt TEXT NOT NULL,
        confidence REAL NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE,
        FOREIGN KEY(chunk_id) REFERENCES normalized_chunks(id) ON DELETE CASCADE,
        FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_normalized_documents_workspace ON normalized_documents(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_normalized_documents_source ON normalized_documents(source_id);
      CREATE INDEX IF NOT EXISTS idx_normalized_chunks_workspace ON normalized_chunks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_normalized_chunks_source ON normalized_chunks(source_id);
      CREATE INDEX IF NOT EXISTS idx_normalized_chunks_document ON normalized_chunks(document_id, chunk_index);
      CREATE INDEX IF NOT EXISTS idx_ingest_stages_document ON ingest_stages(document_id, stage_name);
      CREATE INDEX IF NOT EXISTS idx_ingest_stages_workspace ON ingest_stages(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_rag_evidence_job ON rag_evidence(job_id);
      CREATE INDEX IF NOT EXISTS idx_rag_evidence_workspace ON rag_evidence(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_rag_evidence_source ON rag_evidence(source_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS chunk_search USING fts5(
        content,
        workspace_id UNINDEXED,
        source_id UNINDEXED,
        document_id UNINDEXED,
        chunk_id UNINDEXED
      );
    `,
  },
  {
    version: 6,
    name: "bounded_hierarchical_summaries",
    sql: `
      CREATE TABLE IF NOT EXISTS chunk_summaries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        chunk_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        start_seconds REAL,
        end_seconds REAL,
        created_at TEXT NOT NULL,
        UNIQUE(document_id, chunk_id),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE,
        FOREIGN KEY(chunk_id) REFERENCES normalized_chunks(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS section_summaries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        section_index INTEGER NOT NULL,
        summary TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        chunk_start_index INTEGER NOT NULL,
        chunk_end_index INTEGER NOT NULL,
        start_seconds REAL,
        end_seconds REAL,
        created_at TEXT NOT NULL,
        UNIQUE(document_id, section_index),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS document_overviews (
        document_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        overview TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_version TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES normalized_documents(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_chunk_summaries_document ON chunk_summaries(document_id);
      CREATE INDEX IF NOT EXISTS idx_section_summaries_document ON section_summaries(document_id, section_index);
      CREATE INDEX IF NOT EXISTS idx_document_overviews_workspace ON document_overviews(workspace_id);
    `,
  },
  {
    version: 7,
    name: "legacy_document_chunks_compatibility",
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
  {
    version: 8,
    name: "media_retention_lifecycle",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_media_file_status ON media(workspace_id, file_status);
    `,
  },
  {
    version: 9,
    name: "multi_source_jobs",
    sql: `
      CREATE TABLE IF NOT EXISTS job_sources (
        job_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (job_id, source_id),
        FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE CASCADE,
        FOREIGN KEY(source_id) REFERENCES sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_job_sources_source ON job_sources(source_id);
      INSERT OR IGNORE INTO job_sources (job_id, source_id, position)
      SELECT j.id, j.source_id, 0 FROM jobs j
      JOIN sources s ON s.id = j.source_id
      WHERE j.source_id IS NOT NULL;
    `,
  },
  {
    version: 10,
    name: "multi_source_media_and_evidence",
    sql: `
      CREATE TABLE IF NOT EXISTS job_media (
        job_id TEXT NOT NULL,
        media_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (job_id, media_id),
        FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE CASCADE,
        FOREIGN KEY(media_id) REFERENCES media(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_job_media_media ON job_media(media_id);
      INSERT OR IGNORE INTO job_media (job_id, media_id, position)
      SELECT j.id, j.media_id, 0 FROM jobs j
      WHERE j.media_id IS NOT NULL;

      ALTER TABLE evidence ADD COLUMN source_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_evidence_source_start ON evidence(source_id, start_seconds);

      ALTER TABLE rag_evidence ADD COLUMN media_id TEXT;
    `,
  },
];
