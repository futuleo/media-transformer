import { useEffect, useRef, useState } from "react";
import type {
  Job,
  JobDetail,
  Media,
  OutputFormat,
  Provider,
  SearchResult,
  Source,
  Workspace,
} from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { UploadPanel } from "../../../features/upload/ui/UploadPanel";
import { JobConfig } from "../../../features/job-config/ui/JobConfig";
import { JobTimeline } from "../../../widgets/job-timeline/ui/JobTimeline";
import { TranscriptViewer } from "../../../widgets/transcript-viewer/ui/TranscriptViewer";
import { formatSeconds } from "../../../shared/lib/format";

export function AdminPage() {
  const [media, setMedia] = useState<Media[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [goal, setGoal] = useState("Create a practical learning checklist");
  const [format, setFormat] = useState<OutputFormat>("checklist");
  const [provider, setProvider] = useState("ollama");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [externalTrafficAcknowledged, setExternalTrafficAcknowledged] = useState(false);
  const [retryExternalAcknowledged, setRetryExternalAcknowledged] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [ragEnabled, setRagEnabled] = useState(true);
  const [scopeSourceIds, setScopeSourceIds] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [indexingStatus, setIndexingStatus] = useState<{
    sourceCount: number;
    documentChunkCount: number;
    processingSourceCount: number;
  } | null>(null);
  const activeWorkspaceRef = useRef(selectedWorkspaceId);

  useEffect(() => {
    activeWorkspaceRef.current = selectedWorkspaceId;
  }, [selectedWorkspaceId]);

  async function refreshJobs() {
    try {
      setJobs(await mediaApi.listJobs(selectedWorkspaceId ?? undefined));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load jobs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void Promise.all([
      refreshJobs(),
      mediaApi.listProviders().then(setProviders),
      mediaApi.listWorkspaces().then((items) => {
        setWorkspaces(items);
        setSelectedWorkspaceId(items[0]?.id ?? null);
      }),
    ]).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load data"));
  }, []);

  useEffect(() => {
    if (!selectedWorkspaceId) {
      setSources([]);
      setMedia([]);
      setSelectedMediaId(null);
      setSelectedSourceId(null);
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const workspaceId = selectedWorkspaceId;
    setSearchResults([]);
    setSearching(false);
    void Promise.all([
      mediaApi.listMedia(workspaceId).then((items) => {
        return items;
      }),
      mediaApi.listSources(workspaceId),
      mediaApi.indexingStatus(workspaceId).catch(() => null),
    ])
      .then(([items, workspaceSources, status]) => {
        if (activeWorkspaceRef.current !== workspaceId) return;
        setMedia(items);
        setSources(workspaceSources);
        setIndexingStatus(status);
        setScopeSourceIds((current) =>
          current.filter((id) => workspaceSources.some((source) => source.id === id)),
        );
        const nextMediaId = items.some((item) => item.id === selectedMediaId)
          ? selectedMediaId
          : (items[0]?.id ?? null);
        setSelectedMediaId(nextMediaId);
        const nextSource = workspaceSources.find((source) => source.mediaId === nextMediaId);
        setSelectedSourceId(nextSource?.id ?? null);
      })
      .catch((cause) =>
        setError(cause instanceof Error ? cause.message : "Could not load workspace media"),
      );
  }, [selectedWorkspaceId]);

  useEffect(() => {
    if (!selectedJobId) return;
    const jobId = selectedJobId;
    let active = true;
    setDetail(null);
    async function refreshDetail() {
      try {
        const next = await mediaApi.getJob(jobId, selectedWorkspaceId ?? undefined);
        if (active) setDetail(next);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load job");
      }
    }
    void refreshDetail();
    const timer = window.setInterval(() => void refreshDetail(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedJobId, selectedWorkspaceId]);

  useEffect(() => {
    const timer = window.setInterval(() => void refreshJobs(), 3000);
    return () => window.clearInterval(timer);
  }, [selectedWorkspaceId]);

  async function createWorkspace() {
    if (!workspaceName.trim()) return;
    try {
      const workspace = await mediaApi.createWorkspace({ name: workspaceName.trim() });
      setWorkspaces((current) => [workspace, ...current]);
      setSelectedWorkspaceId(workspace.id);
      setWorkspaceName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create workspace");
    }
  }

  async function createSource() {
    if (!selectedWorkspaceId || !sourceName.trim()) return;
    try {
      const source = await mediaApi.createSource(selectedWorkspaceId, {
        name: sourceName.trim(),
        sourceType: selectedMediaId ? "media" : "text",
        mediaId: selectedMediaId ?? undefined,
      });
      setSources((current) => [source, ...current]);
      setSelectedSourceId(source.id);
      setSourceName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create source");
    }
  }

  async function runSearch() {
    if (!selectedWorkspaceId || !searchQuery.trim()) return;
    const workspaceId = selectedWorkspaceId;
    setSearching(true);
    try {
      const results = ragEnabled
        ? await mediaApi.previewRag(workspaceId, searchQuery.trim(), scopeSourceIds)
        : await mediaApi.search(workspaceId, searchQuery.trim());
      if (activeWorkspaceRef.current !== workspaceId) return;
      setSearchResults(results);
      setError(null);
    } catch (cause) {
      if (activeWorkspaceRef.current === workspaceId) {
        setError(cause instanceof Error ? cause.message : "Could not search workspace");
      }
    } finally {
      if (activeWorkspaceRef.current === workspaceId) setSearching(false);
    }
  }

  function handleSource(source: Source) {
    setSources((current) => [source, ...current.filter((item) => item.id !== source.id)]);
    setSelectedSourceId(source.id);
    if (selectedWorkspaceId) {
      void mediaApi
        .indexingStatus(selectedWorkspaceId)
        .then(setIndexingStatus)
        .catch((cause) =>
          setError(cause instanceof Error ? cause.message : "Could not load indexing status"),
        );
    }
  }

  function selectSource(source: Source) {
    setSelectedSourceId(source.id);
    setExternalTrafficAcknowledged(false);
    setRetryExternalAcknowledged(false);
    if (source.mediaId) setSelectedMediaId(source.mediaId);
  }

  function handleUploaded(item: Media) {
    setMedia((current) => [item, ...current.filter((mediaItem) => mediaItem.id !== item.id)]);
    setSelectedMediaId(item.id);
    setExternalTrafficAcknowledged(false);
    setRetryExternalAcknowledged(false);
    if (selectedWorkspaceId) {
      void Promise.all([
        mediaApi.listMedia(selectedWorkspaceId).then((items) => setMedia(items)),
        mediaApi.listSources(selectedWorkspaceId).then((items) => {
          setSources(items);
          const source = items.find((candidate) => candidate.mediaId === item.id);
          setSelectedSourceId(source?.id ?? null);
        }),
      ]).catch((cause) =>
        setError(cause instanceof Error ? cause.message : "Could not load workspace data"),
      );
    }
  }

  async function createJob() {
    if (!selectedMediaId) return;
    const selectedSource = sources.find((source) => source.id === selectedSourceId);
    if (selectedSource?.mediaId && selectedSource.mediaId !== selectedMediaId) {
      setError("The selected source and media do not match");
      return;
    }
    const providerDetails = providers.find((item) => item.name === provider);
    if (providerDetails?.external && !externalTrafficAcknowledged) {
      setError("External provider acknowledgement is required");
      return;
    }
    setActionBusy(true);
    try {
      const created = await mediaApi.createJob({
        mediaId: selectedMediaId,
        workspaceId: selectedWorkspaceId ?? undefined,
        sourceId: selectedSourceId ?? undefined,
        goal,
        outputFormat: format,
        provider,
        externalTrafficAcknowledged: providers.find((item) => item.name === provider)?.external
          ? externalTrafficAcknowledged
          : undefined,
      });
      setSelectedJobId(created.id);
      setExternalTrafficAcknowledged(false);
      await refreshJobs();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create job");
    } finally {
      setActionBusy(false);
    }
  }

  async function cancelOrRetry(action: "cancel" | "retry") {
    if (!selectedJobId) return;
    let retriedJobId: string | null = null;
    setActionBusy(true);
    try {
      if (action === "retry") {
        const providerDetails = providers.find((item) => item.name === detail?.provider);
        if (providerDetails?.external && !retryExternalAcknowledged) {
          setError("External provider acknowledgement is required before retry");
          setActionBusy(false);
          return;
        }
        const retried = await mediaApi.retryJob(
          selectedJobId,
          selectedWorkspaceId ?? undefined,
          providerDetails?.external ? retryExternalAcknowledged : undefined,
        );
        retriedJobId = retried.id;
        setSelectedJobId(retried.id);
        setRetryExternalAcknowledged(false);
      } else {
        await mediaApi.cancelJob(selectedJobId, selectedWorkspaceId ?? undefined);
      }
      await refreshJobs();
      setDetail(
        await mediaApi.getJob(
          action === "retry" ? (retriedJobId ?? selectedJobId) : selectedJobId,
          selectedWorkspaceId ?? undefined,
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} job`);
    } finally {
      setActionBusy(false);
    }
  }

  function selectJob(job: Job) {
    setDetail(null);
    setSelectedJobId(job.id);
    setRetryExternalAcknowledged(false);
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">
          MT
        </div>
        <div>
          <strong>Media Transformer</strong>
          <small>Local AI workspace</small>
        </div>
        <span className="privacy">
          <span /> Local processing
        </span>
      </header>

      <div className="workspace">
        <section className="workflow-intro" aria-labelledby="workflow-title">
          <div>
            <span className="workflow-kicker">Workspace workflow</span>
            <h1 id="workflow-title">Transform media into evidence-linked output</h1>
          </div>
          <p>
            1. Choose a source · 2. Set the goal · 3. Monitor the job · 4. Seek transcript evidence
          </p>
        </section>
        <nav className="workspace-nav" aria-label="Workspace navigation">
          <div className="workspace-switcher">
            <span>Workspace</span>
            <select
              value={selectedWorkspaceId ?? ""}
              onChange={(event) => {
                setSelectedWorkspaceId(event.target.value || null);
                setExternalTrafficAcknowledged(false);
                setRetryExternalAcknowledged(false);
              }}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
            <input
              aria-label="New workspace name"
              placeholder="New workspace"
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
            />
            <button
              type="button"
              className="secondary-button"
              onClick={() => void createWorkspace()}
            >
              Create
            </button>
          </div>

          <div className="source-nav">
            <span>Sources</span>
            {sources.map((source) => (
              <button
                type="button"
                key={source.id}
                className={selectedSourceId === source.id ? "is-selected" : ""}
                onClick={() => selectSource(source)}
                title={`${source.sourceType} source · ${source.status}`}
                aria-label={`${source.name}, ${source.sourceType} source, ${source.status}`}
              >
                {source.name}
              </button>
            ))}
            <input
              aria-label="New source name"
              placeholder="New source"
              value={sourceName}
              onChange={(event) => setSourceName(event.target.value)}
            />
            <button
              type="button"
              className="secondary-button"
              disabled={!selectedWorkspaceId}
              onClick={() => void createSource()}
            >
              Add
            </button>
          </div>
        </nav>

        <section className="search-panel">
          <div className="search-row">
            <label className="rights-confirmation">
              <input
                type="checkbox"
                checked={ragEnabled}
                onChange={(event) => setRagEnabled(event.target.checked)}
              />
              RAG context preview
            </label>
            {indexingStatus ? (
              <small>
                {indexingStatus.documentChunkCount} document chunks ·{" "}
                {indexingStatus.processingSourceCount} processing
              </small>
            ) : null}
          </div>
          {ragEnabled ? (
            <p className="context-mode">
              Context mode: <strong>Retrieved chunks</strong>
              {detail ? " · Completed outputs may use section summaries or a final overview" : ""}
            </p>
          ) : null}
          {ragEnabled && sources.length ? (
            <div className="source-nav" aria-label="RAG source scope">
              {sources.map((source) => (
                <label key={source.id}>
                  <input
                    type="checkbox"
                    checked={scopeSourceIds.includes(source.id)}
                    onChange={(event) => {
                      setScopeSourceIds((current) =>
                        event.target.checked
                          ? [...current, source.id]
                          : current.filter((id) => id !== source.id),
                      );
                    }}
                  />
                  {source.name}
                </label>
              ))}
            </div>
          ) : null}
          <div className="search-row">
            <input
              aria-label="Search transcripts and output"
              placeholder="Search transcripts and output"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
            />
            <button
              type="button"
              className="primary-button"
              disabled={!selectedWorkspaceId || searching}
              onClick={() => void runSearch()}
            >
              {searching ? "Retrieving…" : ragEnabled ? "Preview RAG" : "Search"}
            </button>
          </div>
          {searching ? (
            <p className="empty-text">Retrieving workspace context…</p>
          ) : searchResults.length ? (
            <div className="search-results">
              {searchResults.map((result) => (
                <button
                  type="button"
                  key={`${result.entityType}-${result.entityId}`}
                  onClick={() => {
                    if (result.jobId) setSelectedJobId(result.jobId);
                  }}
                >
                  <strong>{result.entityType}</strong>
                  {typeof result.startSeconds === "number" ? (
                    <time>{formatSeconds(result.startSeconds)}</time>
                  ) : null}
                  {typeof result.pageNumber === "number" ? (
                    <time>Page {result.pageNumber}</time>
                  ) : null}
                  {typeof result.charStart === "number" && typeof result.charEnd === "number" ? (
                    <time>
                      Chars {result.charStart}-{result.charEnd}
                    </time>
                  ) : null}
                  <span>{result.excerpt}</span>
                </button>
              ))}
            </div>
          ) : searchQuery ? (
            <p className="empty-text">No matching workspace content.</p>
          ) : null}
        </section>

        <div className="setup-grid">
          <UploadPanel
            media={media}
            selectedId={selectedMediaId}
            workspaceId={selectedWorkspaceId}
            onMedia={handleUploaded}
            onSource={handleSource}
          />
          <JobConfig
            goal={goal}
            format={format}
            provider={provider}
            providers={providers}
            providerName={providers.find((item) => item.name === provider)?.name ?? provider}
            providerHost={providers.find((item) => item.name === provider)?.endpointHost}
            externalProvider={providers.find((item) => item.name === provider)?.external ?? false}
            externalTrafficAcknowledged={externalTrafficAcknowledged}
            mediaSelected={Boolean(selectedMediaId)}
            sourceMatched={
              !sources.find((source) => source.id === selectedSourceId)?.mediaId ||
              sources.find((source) => source.id === selectedSourceId)?.mediaId === selectedMediaId
            }
            busy={actionBusy}
            onGoal={setGoal}
            onFormat={setFormat}
            onProvider={(value) => {
              setProvider(value);
              setExternalTrafficAcknowledged(false);
            }}
            onExternalTrafficAcknowledged={setExternalTrafficAcknowledged}
            onSubmit={() => void createJob()}
          />
        </div>

        <JobTimeline
          jobs={jobs}
          activeId={selectedJobId}
          loading={loading}
          error={error}
          onSelect={selectJob}
        />

        {detail ? (
          <TranscriptViewer
            detail={detail}
            busy={actionBusy}
            externalProvider={
              providers.find((item) => item.name === detail.provider)?.external === true
            }
            externalTrafficAcknowledged={retryExternalAcknowledged}
            onExternalTrafficAcknowledged={setRetryExternalAcknowledged}
            providerHost={providers.find((item) => item.name === detail.provider)?.endpointHost}
            onCancel={() => void cancelOrRetry("cancel")}
            onRetry={() => void cancelOrRetry("retry")}
          />
        ) : (
          <section className="detail-empty">
            <span aria-hidden="true">▱</span>
            <h2>Select a job to inspect output</h2>
            <p>Transcript evidence and timestamp seeking will appear here.</p>
          </section>
        )}
      </div>
    </main>
  );
}
