import { useEffect, useState } from "react";
import type { Job, JobDetail, Media, OutputFormat, SearchResult, Source, Workspace } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { UploadPanel } from "../../../features/upload/ui/UploadPanel";
import { JobConfig } from "../../../features/job-config/ui/JobConfig";
import { JobTimeline } from "../../../widgets/job-timeline/ui/JobTimeline";
import { TranscriptViewer } from "../../../widgets/transcript-viewer/ui/TranscriptViewer";

export function AdminPage() {
  const [media, setMedia] = useState<Media[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [goal, setGoal] = useState("Create a practical learning checklist");
  const [format, setFormat] = useState<OutputFormat>("checklist");
  const [provider, setProvider] = useState("ollama");
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState(() => (window.location.hash.slice(2) || "jobs"));
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");

  async function refreshJobs() {
    try {
      setJobs(await mediaApi.listJobs());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load jobs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void Promise.all([
      mediaApi.listMedia().then((items) => {
        setMedia(items);
        setSelectedMediaId(items[0]?.id ?? null);
      }),
      refreshJobs(),
    ]).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load data"));
  }, []);

  useEffect(() => {
    if (!selectedJobId) return;
    const jobId = selectedJobId;
    let active = true;
    setDetail(null);
    async function refreshDetail() {
      try {
        const next = await mediaApi.getJob(jobId);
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
  }, [selectedJobId]);

  useEffect(() => {
    const timer = window.setInterval(() => void refreshJobs(), 3000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleHash = () => setActiveView(window.location.hash.slice(2) || "jobs");
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  useEffect(() => {
    void Promise.all([
      mediaApi.listWorkspaces().then(setWorkspaces),
      mediaApi.listSources().then(setSources),
    ]).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load workspace data"));
  }, []);

  function navigate(view: string) {
    window.location.hash = `/${view}`;
    setActiveView(view);
  }

  async function createWorkspace() {
    if (!workspaceName.trim()) return;
    try {
      const created = await mediaApi.createWorkspace({ name: workspaceName.trim() });
      setWorkspaces((current) => [created, ...current]);
      setWorkspaceName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create workspace");
    }
  }

  async function runSearch() {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    try {
      setSearchResults(await mediaApi.search(searchQuery));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Search failed");
    }
  }

  function selectMedia(item: Media) {
    setSelectedMediaId(item.id);
  }

  function handleUploaded(item: Media) {
    setMedia((current) => [item, ...current.filter((mediaItem) => mediaItem.id !== item.id)]);
    setSelectedMediaId(item.id);
  }

  async function createJob() {
    if (!selectedMediaId) return;
    setActionBusy(true);
    try {
      const created = await mediaApi.createJob({
        mediaId: selectedMediaId,
        goal,
        outputFormat: format,
        provider,
      });
      setSelectedJobId(created.id);
      await refreshJobs();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create job");
    } finally {
      setActionBusy(false);
    }
  }

  async function cancelOrRetry(action: "cancel" | "retry") {
    if (!selectedJobId) return;
    setActionBusy(true);
    try {
      if (action === "retry") {
        await mediaApi.retryJob(selectedJobId);
      } else {
        await mediaApi.cancelJob(selectedJobId);
      }
      await refreshJobs();
      setDetail(await mediaApi.getJob(selectedJobId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} job`);
    } finally {
      setActionBusy(false);
    }
  }

  function selectJob(job: Job) {
    setDetail(null);
    setSelectedJobId(job.id);
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">MT</div>
        <div><strong>Media Transformer</strong><small>Local AI workspace</small></div>
        <span className="privacy"><span /> Local processing</span>
      </header>
      <nav className="app-nav" aria-label="Workspace navigation">
        {["workspaces", "sources", "jobs", "transcript", "outputs"].map((view) => (
          <button
            type="button"
            key={view}
            className={activeView === view ? "is-active" : ""}
            onClick={() => navigate(view)}
          >
            {view[0].toUpperCase() + view.slice(1)}
          </button>
        ))}
      </nav>

      <div className="workspace">
        {activeView === "workspaces" ? (
          <section className="panel">
            <div className="panel__heading"><h2>Workspaces</h2><span>{workspaces.length}</span></div>
            <div className="field">
              <label htmlFor="workspace-name">Create workspace</label>
              <input
                id="workspace-name"
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
                placeholder="Workshop or project name"
              />
            </div>
            <button className="secondary-button" type="button" onClick={() => void createWorkspace()} disabled={!workspaceName.trim()}>
              Create workspace
            </button>
            <div className="workspace-list">
              {workspaces.map((workspace) => (
                <article key={workspace.id}>
                  <strong>{workspace.name}</strong>
                  {workspace.description ? <p>{workspace.description}</p> : null}
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {activeView === "sources" ? (
          <section className="panel">
            <div className="panel__heading"><h2>Sources</h2><span>{sources.length}</span></div>
            <div className="search-row">
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void runSearch(); }}
                placeholder="Search transcript and outputs"
              />
              <button className="secondary-button" type="button" onClick={() => void runSearch()}>Search</button>
            </div>
            {searchResults.length ? (
              <div className="search-results">
                {searchResults.map((result) => (
                  <article key={result.id}>
                    <span className="status">{result.kind}</span>
                    {typeof result.startSeconds === "number" ? (
                      <a href={result.timestampUrl ?? `#/transcript`} onClick={(event) => event.preventDefault()}>
                        {Math.floor(result.startSeconds)}s
                      </a>
                    ) : null}
                    <p>{result.text}</p>
                  </article>
                ))}
              </div>
            ) : (
              <div className="media-list">
                {sources.map((source) => (
                  <article className="media-card" key={source.id}>
                    <span className="media-card__icon" aria-hidden="true">M</span>
                    <span><strong>{source.name}</strong><small>{source.tags.join(", ") || "No tags"}</small></span>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {activeView === "jobs" ? (
          <>
            <div className="setup-grid">
              <UploadPanel media={media} selectedId={selectedMediaId} onMedia={handleUploaded} />
              <JobConfig
                goal={goal}
                format={format}
                provider={provider}
                mediaSelected={Boolean(selectedMediaId)}
                busy={actionBusy}
                onGoal={setGoal}
                onFormat={setFormat}
                onProvider={setProvider}
                onSubmit={() => void createJob()}
              />
            </div>
            <JobTimeline
              jobs={jobs}
              activeId={selectedJobId}
              loading={loading}
              error={error}
              onSelect={(job) => { selectJob(job); navigate("transcript"); }}
            />
          </>
        ) : null}

        {(activeView === "transcript" || activeView === "outputs") ? (
          detail ? (
            <TranscriptViewer
              detail={detail}
              busy={actionBusy}
              onCancel={() => void cancelOrRetry("cancel")}
              onRetry={() => void cancelOrRetry("retry")}
            />
          ) : (
            <section className="detail-empty">
              <span aria-hidden="true">▱</span>
              <h2>Select a job to inspect {activeView}</h2>
              <p>Transcript evidence and timestamp seeking will appear here.</p>
            </section>
          )
        ) : null}
      </div>
    </main>
  );
}
