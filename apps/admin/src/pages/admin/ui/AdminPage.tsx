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
import { SystemStatus, type ReadinessStatus } from "../../../widgets/system-status/ui/SystemStatus";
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
  const [workspaceManagerOpen, setWorkspaceManagerOpen] = useState(false);
  const [sourceManagerOpen, setSourceManagerOpen] = useState(false);
  const [apiStatus, setApiStatus] = useState<ReadinessStatus>("pending");
  const selectedWorkspaceRef = useRef(selectedWorkspaceId);
  useEffect(() => {
    selectedWorkspaceRef.current = selectedWorkspaceId;
  }, [selectedWorkspaceId]);
  const [recordingReady] = useState<ReadinessStatus>(() =>
    typeof window !== "undefined" &&
    "MediaRecorder" in window &&
    Boolean(navigator.mediaDevices?.getUserMedia)
      ? "success"
      : "failed",
  );

  async function refreshJobs(rethrow = false) {
    const workspaceAtRequest = selectedWorkspaceRef.current;
    try {
      const nextJobs = await mediaApi.listJobs(workspaceAtRequest ?? undefined);
      if (workspaceAtRequest === selectedWorkspaceRef.current) {
        setJobs(nextJobs);
        setError(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load jobs");
      if (rethrow) throw cause;
    } finally {
      if (workspaceAtRequest === selectedWorkspaceRef.current) setLoading(false);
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
    ])
      .then(() => setApiStatus("success"))
      .catch((cause) => {
        setApiStatus("failed");
        setError(cause instanceof Error ? cause.message : "Could not load data");
      });
  }, []);

  useEffect(() => {
    if (!selectedWorkspaceId) {
      setSources([]);
      setMedia([]);
      setSelectedMediaId(null);
      setSelectedSourceId(null);
      setSelectedJobId(null);
      setDetail(null);
      setSearchQuery("");
      setSearchResults([]);
      setMedia([]);
      setSources([]);
      return;
    }
    setSearchQuery("");
    setSearchResults([]);
    let active = true;
    void Promise.all([
      mediaApi.listMedia(selectedWorkspaceId).then((items) => {
        return items;
      }),
      mediaApi.listSources(selectedWorkspaceId),
    ])
      .then(([items, workspaceSources]) => {
        if (!active) return;
        setMedia(items);
        setSources(workspaceSources);
        const nextMediaId = items.some((item) => item.id === selectedMediaId)
          ? selectedMediaId
          : (items[0]?.id ?? null);
        setSelectedMediaId(nextMediaId);
        const nextSource = workspaceSources.find((source) => source.mediaId === nextMediaId);
        setSelectedSourceId(nextSource?.id ?? null);
      })
      .catch((cause) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load workspace media");
        }
      });
    return () => {
      active = false;
    };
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

  async function renameWorkspace() {
    if (!selectedWorkspaceId || !workspaceName.trim()) return;
    try {
      const updated = await mediaApi.updateWorkspace(selectedWorkspaceId, {
        name: workspaceName.trim(),
      });
      setWorkspaces((current) =>
        current.map((workspace) => (workspace.id === updated.id ? updated : workspace)),
      );
      setWorkspaceName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not rename workspace");
    }
  }

  async function removeWorkspace() {
    if (!selectedWorkspaceId) return;
    try {
      await mediaApi.deleteWorkspace(selectedWorkspaceId);
      const remaining = workspaces.filter((workspace) => workspace.id !== selectedWorkspaceId);
      setWorkspaces(remaining);
      setSelectedWorkspaceId(remaining[0]?.id ?? null);
      setWorkspaceManagerOpen(false);
      setSelectedJobId(null);
      setDetail(null);
      setExternalTrafficAcknowledged(false);
      setRetryExternalAcknowledged(false);
      setSearchQuery("");
      setSearchResults([]);
      setMedia([]);
      setSources([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove workspace");
    }
  }

  async function renameSource() {
    if (!selectedWorkspaceId || !selectedSourceId || !sourceName.trim()) return;
    try {
      const updated = await mediaApi.updateSource(selectedWorkspaceId, selectedSourceId, {
        name: sourceName.trim(),
      });
      setSources((current) =>
        current.map((source) => (source.id === updated.id ? updated : source)),
      );
      setSourceName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not rename source");
    }
  }

  async function removeSource() {
    if (!selectedWorkspaceId || !selectedSourceId) return;
    try {
      await mediaApi.deleteSource(selectedWorkspaceId, selectedSourceId);
      const remaining = sources.filter((source) => source.id !== selectedSourceId);
      setSources(remaining);
      const nextSource = remaining[0];
      setSelectedSourceId(nextSource?.id ?? null);
      setSelectedMediaId(nextSource?.mediaId ?? null);
      setSelectedJobId(null);
      setDetail(null);
      setExternalTrafficAcknowledged(false);
      setRetryExternalAcknowledged(false);
      await refreshJobs();
      setSourceManagerOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove source");
    }
  }

  async function runSearch() {
    if (!selectedWorkspaceId || !searchQuery.trim()) return;
    try {
      setSearchResults(await mediaApi.search(selectedWorkspaceId, searchQuery.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not search workspace");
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

  async function retryReadinessChecks() {
    setApiStatus("pending");
    try {
      await Promise.all([
        refreshJobs(true),
        mediaApi.listProviders().then(setProviders),
        mediaApi.listWorkspaces().then(setWorkspaces),
      ]);
      setApiStatus("success");
    } catch (cause) {
      setApiStatus("failed");
      setError(cause instanceof Error ? cause.message : "Could not retry system checks");
    }
  }

  const readinessChecks = [
    {
      label: "Base recording",
      status: recordingReady,
      detail:
        recordingReady === "success"
          ? "Browser recording is available"
          : "Recording is unavailable",
    },
    {
      label: "API & provider",
      status:
        apiStatus === "success"
          ? providers.length
            ? ("success" as ReadinessStatus)
            : ("pending" as ReadinessStatus)
          : apiStatus,
      detail:
        apiStatus === "failed"
          ? "Connection needs a retry"
          : providers.length
            ? `${providers.length} provider${providers.length === 1 ? "" : "s"} connected`
            : "Connecting",
    },
    {
      label: "Source import",
      status: loading
        ? ("pending" as ReadinessStatus)
        : media.length || sources.length
          ? "success"
          : "pending",
      detail: media.length || sources.length ? "Source import is working" : "Ready for a source",
    },
    {
      label: "Job execution",
      status: jobs.length
        ? jobs.some((job) => job.status === "running" || job.status === "queued")
          ? ("pending" as ReadinessStatus)
          : jobs.some((job) => job.status === "failed")
            ? ("failed" as ReadinessStatus)
            : ("success" as ReadinessStatus)
        : ("pending" as ReadinessStatus),
      detail: jobs.length
        ? `${jobs.length} job${jobs.length === 1 ? "" : "s"} available`
        : "Ready for a job",
    },
    {
      label: "Evidence & output",
      status:
        detail?.evidence.length || detail?.output
          ? ("success" as ReadinessStatus)
          : ("pending" as ReadinessStatus),
      detail:
        detail?.evidence.length || detail?.output
          ? "Evidence and output checks passed"
          : "Waiting for completed output",
    },
  ];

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
        <nav className="workflow-steps" aria-label="Workflow steps">
          <span className={selectedWorkspaceId ? "is-current" : ""}>1. Workspace</span>
          <span className={selectedMediaId ? "is-current" : ""}>2. Source</span>
          <span className={selectedMediaId ? "is-current" : ""}>3. Setup</span>
          <span className={selectedJobId ? "is-current" : ""}>4. Evidence & output</span>
        </nav>
        <SystemStatus checks={readinessChecks} onRetry={() => void retryReadinessChecks()} />
        <nav className="workspace-nav" aria-label="Workspace navigation">
          <div className="workspace-switcher">
            <span>Workspace</span>
            <select
              value={selectedWorkspaceId ?? ""}
              onChange={(event) => {
                setSelectedWorkspaceId(event.target.value || null);
                setSelectedJobId(null);
                setDetail(null);
                setExternalTrafficAcknowledged(false);
                setRetryExternalAcknowledged(false);
                setSearchQuery("");
                setSearchResults([]);
              }}
            >
              {!workspaces.length ? <option value="">No workspace</option> : null}
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setWorkspaceName("");
                setWorkspaceManagerOpen((open) => !open);
              }}
            >
              Manage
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
            <button
              type="button"
              className="secondary-button"
              disabled={!selectedSourceId}
              onClick={() => {
                const source = sources.find((item) => item.id === selectedSourceId);
                setSourceName(source?.name ?? "");
                setSourceManagerOpen((open) => !open);
              }}
            >
              Manage
            </button>
            <button
              type="button"
              className="primary-button compact-button"
              disabled={!selectedWorkspaceId}
              onClick={() =>
                document.getElementById("source-import")?.scrollIntoView({ behavior: "smooth" })
              }
            >
              Import
            </button>
          </div>
        </nav>

        {workspaceManagerOpen ? (
          <section className="context-panel" aria-labelledby="workspace-manager-title">
            <div className="context-panel__heading">
              <div>
                <span>Workspace</span>
                <h2 id="workspace-manager-title">Manage workspace</h2>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setWorkspaceManagerOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="context-panel__grid">
              <label className="field">
                <span>Rename workspace</span>
                <input
                  value={workspaceName}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                  placeholder="Workspace name"
                />
              </label>
              <div className="context-panel__actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void renameWorkspace()}
                  disabled={!workspaceName.trim()}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void createWorkspace()}
                  disabled={!workspaceName.trim()}
                >
                  Create as new
                </button>
              </div>
            </div>
            <button
              type="button"
              className="danger-button"
              onClick={() => void removeWorkspace()}
              disabled={!selectedWorkspaceId}
            >
              Remove selected workspace
            </button>
          </section>
        ) : null}

        {sourceManagerOpen ? (
          <section className="context-panel" aria-labelledby="source-manager-title">
            <div className="context-panel__heading">
              <div>
                <span>Source</span>
                <h2 id="source-manager-title">Manage source</h2>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setSourceManagerOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="context-panel__grid">
              <label className="field">
                <span>Rename source</span>
                <input
                  value={sourceName}
                  onChange={(event) => setSourceName(event.target.value)}
                  placeholder="Source name"
                />
              </label>
              <div className="context-panel__actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void renameSource()}
                  disabled={!sourceName.trim()}
                >
                  Rename
                </button>
              </div>
            </div>
            <button
              type="button"
              className="danger-button"
              onClick={() => void removeSource()}
              disabled={!selectedSourceId}
            >
              Remove selected source
            </button>
          </section>
        ) : null}

        <section className="search-panel">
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
              disabled={!selectedWorkspaceId}
              onClick={() => void runSearch()}
            >
              Search
            </button>
          </div>
          {searchResults.length ? (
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
                  <span>{result.excerpt}</span>
                </button>
              ))}
            </div>
          ) : searchQuery ? (
            <p className="empty-text">No matching workspace content.</p>
          ) : null}
        </section>

        <div className="setup-grid">
          <div id="source-import">
            <UploadPanel
              media={media}
              selectedId={selectedMediaId}
              workspaceId={selectedWorkspaceId}
              onMedia={handleUploaded}
            />
          </div>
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
          onRetry={() => void refreshJobs()}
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
