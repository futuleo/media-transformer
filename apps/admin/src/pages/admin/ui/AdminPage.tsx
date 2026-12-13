import { useEffect, useState } from "react";
import type { Job, JobDetail, Media, OutputFormat } from "../../../shared/types/contracts";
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
        if (!detail) throw new Error("Original job details are unavailable");
        const retried = await mediaApi.createJob({
          mediaId: detail.mediaId,
          goal: detail.goal,
          outputFormat: detail.outputFormat,
          provider: detail.provider,
        });
        setSelectedJobId(retried.id);
      } else {
        await mediaApi.cancelJob(selectedJobId);
      }
      await refreshJobs();
      if (action === "cancel") setDetail(await mediaApi.getJob(selectedJobId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} job`);
    } finally {
      setActionBusy(false);
    }
  }

  function selectJob(job: Job) {
    setSelectedJobId(job.id);
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">MT</div>
        <div><strong>Media Transformer</strong><small>Local AI workspace</small></div>
        <span className="privacy"><span /> Local processing</span>
      </header>

      <div className="workspace">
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
          onSelect={selectJob}
        />

        {detail ? (
          <TranscriptViewer
            detail={detail}
            busy={actionBusy}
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
