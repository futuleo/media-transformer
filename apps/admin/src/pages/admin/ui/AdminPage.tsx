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
import { formatSeconds } from "../../../shared/lib/format";
import { UploadPanel } from "../../../features/upload/ui/UploadPanel";
import { JobConfig } from "../../../features/job-config/ui/JobConfig";
import { JobTimeline } from "../../../widgets/job-timeline/ui/JobTimeline";
import { TranscriptViewer } from "../../../widgets/transcript-viewer/ui/TranscriptViewer";
import {
  SystemStatus,
  type ReadinessCheck,
  type ReadinessStatus,
} from "../../../widgets/system-status/ui/SystemStatus";

type View = "outcomes" | "create";

export function AdminPage() {
  const [activeView, setActiveView] = useState<View>("outcomes");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceManagerOpen, setWorkspaceManagerOpen] = useState(false);

  const [sources, setSources] = useState<Source[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [media, setMedia] = useState<Media[]>([]);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);

  const [goal, setGoal] = useState("Create a practical learning checklist");
  const [format, setFormat] = useState<OutputFormat>("checklist");
  const [provider, setProvider] = useState("ollama");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [externalTrafficAcknowledged, setExternalTrafficAcknowledged] = useState(false);

  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [retryExternalAcknowledged, setRetryExternalAcknowledged] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiStatus, setApiStatus] = useState<ReadinessStatus>("pending");

  const workspaceRef = useRef(selectedWorkspaceId);
  useEffect(() => {
    workspaceRef.current = selectedWorkspaceId;
  }, [selectedWorkspaceId]);

  async function refreshJobs(rethrow = false) {
    const workspaceAtRequest = workspaceRef.current;
    try {
      const next = await mediaApi.listJobs(workspaceAtRequest ?? undefined);
      if (workspaceAtRequest === workspaceRef.current) {
        setJobs(next);
        setError(null);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not load outcomes";
      setError(message);
      if (rethrow) throw cause;
    } finally {
      if (workspaceAtRequest === workspaceRef.current) setLoading(false);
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
      setMedia([]);
      setSources([]);
      setSelectedMediaId(null);
      setSelectedSourceId(null);
      setSelectedJobId(null);
      setDetail(null);
      setSearchQuery("");
      setSearchResults([]);
      return;
    }

    let active = true;
    setMedia([]);
    setSources([]);
    setSelectedMediaId(null);
    setSelectedSourceId(null);
    setSearchQuery("");
    setSearchResults([]);

    void Promise.all([
      mediaApi.listMedia(selectedWorkspaceId),
      mediaApi.listSources(selectedWorkspaceId),
    ])
      .then(([workspaceMedia, workspaceSources]) => {
        if (!active) return;
        setMedia(workspaceMedia);
        setSources(workspaceSources);
        setSelectedMediaId(workspaceMedia[0]?.id ?? null);
        const matchingSource = workspaceSources.find(
          (source) => source.mediaId === workspaceMedia[0]?.id,
        );
        setSelectedSourceId(matchingSource?.id ?? workspaceSources[0]?.id ?? null);
      })
      .catch((cause) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load workspace data");
        }
      });
    return () => {
      active = false;
    };
  }, [selectedWorkspaceId]);

  useEffect(() => {
    if (!selectedJobId) {
      setDetail(null);
      return;
    }
    const jobId = selectedJobId;
    let active = true;
    setDetail(null);
    async function refreshDetail() {
      try {
        const next = await mediaApi.getJob(jobId, workspaceRef.current ?? undefined);
        if (active) setDetail(next);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load outcome");
      }
    }
    void refreshDetail();
    const timer = window.setInterval(() => void refreshDetail(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedJobId]);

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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove workspace");
    }
  }

  function handleUploaded(item: Media) {
    setMedia((current) => [item, ...current.filter((candidate) => candidate.id !== item.id)]);
    setSelectedMediaId(item.id);
    setExternalTrafficAcknowledged(false);
  }

  function selectSource(source: Source) {
    setSelectedSourceId(source.id);
    setExternalTrafficAcknowledged(false);
    if (source.mediaId) setSelectedMediaId(source.mediaId);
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
        externalTrafficAcknowledged: providerDetails?.external
          ? externalTrafficAcknowledged
          : undefined,
      });
      setSelectedJobId(created.id);
      setExternalTrafficAcknowledged(false);
      await refreshJobs();
      setActiveView("outcomes");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create outcome");
    } finally {
      setActionBusy(false);
    }
  }

  async function cancelOrRetry(action: "cancel" | "retry") {
    if (!selectedJobId) return;
    setActionBusy(true);
    try {
      if (action === "cancel") {
        await mediaApi.cancelJob(selectedJobId, selectedWorkspaceId ?? undefined);
      } else {
        const providerDetails = providers.find((item) => item.name === detail?.provider);
        if (providerDetails?.external && !retryExternalAcknowledged) {
          setError("External provider acknowledgement is required before retry");
          return;
        }
        const retried = await mediaApi.retryJob(
          selectedJobId,
          selectedWorkspaceId ?? undefined,
          providerDetails?.external ? retryExternalAcknowledged : undefined,
        );
        setSelectedJobId(retried.id);
        setRetryExternalAcknowledged(false);
      }
      await refreshJobs();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} outcome`);
    } finally {
      setActionBusy(false);
    }
  }

  async function deleteOutcome(jobId: string) {
    if (!selectedWorkspaceId) return;
    try {
      await mediaApi.deleteJob(jobId, selectedWorkspaceId);
      await refreshJobs();
      if (selectedJobId === jobId) {
        setSelectedJobId(null);
        setDetail(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete outcome");
    }
  }

  function downloadOutcome() {
    if (!detail?.output) return;
    const blob = new Blob([JSON.stringify(detail.output, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${detail.outputFormat}-${detail.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function runSearch() {
    if (!selectedWorkspaceId || !searchQuery.trim()) return;
    try {
      setSearchResults(await mediaApi.search(selectedWorkspaceId, searchQuery.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not search workspace");
    }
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
      setError(cause instanceof Error ? cause.message : "Could not retry checks");
    }
  }

  const recordingReady: ReadinessStatus =
    typeof window !== "undefined" &&
    "MediaRecorder" in window &&
    Boolean(navigator.mediaDevices?.getUserMedia)
      ? "success"
      : "failed";
  const readinessChecks: ReadinessCheck[] = [
    {
      label: "Base recording",
      status: recordingReady,
      detail:
        recordingReady === "success" ? "Browser recording is available" : "Recording unavailable",
    },
    {
      label: "API & provider",
      status: apiStatus === "success" ? (providers.length ? "success" : "pending") : apiStatus,
      detail:
        apiStatus === "failed"
          ? "Connection needs a retry"
          : providers.length
            ? `${providers.length} provider${providers.length === 1 ? "" : "s"} connected`
            : "Connecting",
    },
    {
      label: "Source import",
      status: loading ? "pending" : media.length || sources.length ? "success" : "pending",
      detail: media.length || sources.length ? "Source import is working" : "Ready for a source",
    },
    {
      label: "Job execution",
      status: jobs.length
        ? jobs.some((job) => job.status === "running" || job.status === "queued")
          ? "pending"
          : jobs.some((job) => job.status === "failed")
            ? "failed"
            : "success"
        : "pending",
      detail: jobs.length
        ? `${jobs.length} outcome${jobs.length === 1 ? "" : "s"} available`
        : "Ready for a job",
    },
    {
      label: "Evidence & output",
      status: detail?.evidence.length || detail?.output ? "success" : "pending",
      detail:
        detail?.evidence.length || detail?.output
          ? "Evidence and output checks passed"
          : "Waiting for completed output",
    },
  ];

  return (
    <main className="app-shell app-shell--sidebar">
      <aside className="app-sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            MT
          </div>
          <div>
            <strong>Media Transformer</strong>
            <small>Local AI workspace</small>
          </div>
        </div>

        <div className="sidebar-workspace">
          <span>Workspace</span>
          <select
            aria-label="Active workspace"
            value={selectedWorkspaceId ?? ""}
            onChange={(event) => {
              setSelectedWorkspaceId(event.target.value || null);
              setSelectedJobId(null);
              setDetail(null);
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
              setWorkspaceName(
                workspaces.find((workspace) => workspace.id === selectedWorkspaceId)?.name ?? "",
              );
              setWorkspaceManagerOpen((open) => !open);
            }}
          >
            Manage workspace
          </button>
          {workspaceManagerOpen ? (
            <div className="sidebar-manager">
              <label className="field">
                <span>Name</span>
                <input
                  value={workspaceName}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                  placeholder="Workspace name"
                />
              </label>
              <div className="sidebar-manager__actions">
                <button
                  type="button"
                  className="secondary-button"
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
                  Create
                </button>
              </div>
              <button
                type="button"
                className="danger-button"
                onClick={() => void removeWorkspace()}
                disabled={!selectedWorkspaceId}
              >
                Remove
              </button>
            </div>
          ) : null}
        </div>

        <nav className="sidebar-nav" aria-label="Workspace views">
          <button
            type="button"
            className={activeView === "outcomes" ? "is-active" : ""}
            aria-current={activeView === "outcomes" ? "page" : undefined}
            onClick={() => setActiveView("outcomes")}
          >
            Outcomes
            <span>{jobs.length}</span>
          </button>
          <button
            type="button"
            className={activeView === "create" ? "is-active" : ""}
            aria-current={activeView === "create" ? "page" : undefined}
            onClick={() => setActiveView("create")}
          >
            New outcome
          </button>
        </nav>

        <SystemStatus checks={readinessChecks} onRetry={() => void retryReadinessChecks()} />
      </aside>

      <section className="app-main">
        {activeView === "create" ? (
          <div className="page-view">
            <header className="page-header">
              <div>
                <span>New outcome</span>
                <h1>Create an outcome</h1>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setActiveView("outcomes")}
              >
                Cancel
              </button>
            </header>

            {sources.length ? (
              <section className="source-picker" aria-labelledby="source-picker-title">
                <div className="section-title">
                  <h2 id="source-picker-title">1. Choose sources</h2>
                  <span>{sources.length}</span>
                </div>
                <div className="source-picker__list">
                  {sources.map((source) => (
                    <button
                      type="button"
                      key={source.id}
                      className={selectedSourceId === source.id ? "is-selected" : ""}
                      onClick={() => selectSource(source)}
                    >
                      <strong>{source.name}</strong>
                      <small>
                        {source.sourceType} · {source.status}
                      </small>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <div className="create-grid">
              <section>
                <div className="section-title">
                  <h2>2. Add a source</h2>
                </div>
                <UploadPanel
                  media={media}
                  selectedId={selectedMediaId}
                  workspaceId={selectedWorkspaceId}
                  onMedia={handleUploaded}
                />
              </section>
              <section>
                <div className="section-title">
                  <h2>3. Configure outcome</h2>
                </div>
                <JobConfig
                  goal={goal}
                  format={format}
                  provider={provider}
                  providers={providers}
                  providerName={providers.find((item) => item.name === provider)?.name ?? provider}
                  providerHost={providers.find((item) => item.name === provider)?.endpointHost}
                  externalProvider={
                    providers.find((item) => item.name === provider)?.external ?? false
                  }
                  externalTrafficAcknowledged={externalTrafficAcknowledged}
                  mediaSelected={Boolean(selectedMediaId)}
                  sourceMatched={
                    !sources.find((source) => source.id === selectedSourceId)?.mediaId ||
                    sources.find((source) => source.id === selectedSourceId)?.mediaId ===
                      selectedMediaId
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
              </section>
            </div>
          </div>
        ) : (
          <div className="page-view">
            <header className="page-header">
              <div>
                <span>Workspace outcomes</span>
                <h1>Outcomes</h1>
              </div>
              <button
                type="button"
                className="primary-button compact-button"
                onClick={() => setActiveView("create")}
              >
                New outcome
              </button>
            </header>

            <section className="search-panel outcomes-search" aria-label="Search outcomes">
              <div className="search-row">
                <input
                  aria-label="Search outcomes"
                  placeholder="Search outcomes"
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
              ) : null}
            </section>

            <JobTimeline
              jobs={jobs}
              activeId={selectedJobId}
              loading={loading}
              error={error}
              onSelect={(job) => {
                setDetail(null);
                setSelectedJobId(job.id);
              }}
              onRetry={() => void refreshJobs()}
            />

            {detail ? (
              <>
                <TranscriptViewer
                  detail={detail}
                  busy={actionBusy}
                  externalProvider={
                    providers.find((item) => item.name === detail.provider)?.external === true
                  }
                  externalTrafficAcknowledged={retryExternalAcknowledged}
                  onExternalTrafficAcknowledged={setRetryExternalAcknowledged}
                  providerHost={
                    providers.find((item) => item.name === detail.provider)?.endpointHost
                  }
                  onCancel={() => void cancelOrRetry("cancel")}
                  onRetry={() => void cancelOrRetry("retry")}
                />
                {detail.output ? (
                  <div className="outcome-actions">
                    <button type="button" className="secondary-button" onClick={downloadOutcome}>
                      Download JSON
                    </button>
                    <button
                      type="button"
                      className="danger-button"
                      onClick={() => void deleteOutcome(detail.id)}
                    >
                      Delete outcome
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <section className="detail-empty">
                <span aria-hidden="true">▱</span>
                <h2>Select an outcome to inspect it</h2>
                <p>Evidence, timestamped transcript, and downloadable output will appear here.</p>
              </section>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
