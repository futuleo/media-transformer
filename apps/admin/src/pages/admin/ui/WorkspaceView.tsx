import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Job,
  JobDetail as JobDetailData,
  Provider,
  Workspace,
} from "../../../shared/types/contracts";
import { LiveRegion, Notice } from "../../../shared/ui/feedback";
import { panelId, tabId } from "../../../shared/lib/tabIds";
import { Tabs } from "../../../shared/ui/Tabs";
import {
  STATUS_LABEL,
  formatLabel,
  isActiveStatus,
  jobsForSource,
} from "../../../entities/job/model/job";
import { findProvider } from "../../../entities/provider/model/provider";
import { isProcessable } from "../../../entities/source/model/source";
import { AddSourceDialog, type AddedSource } from "../../../features/source-add/ui/AddSourceDialog";
import {
  CreateJobDialog,
  type ProviderLoadState,
} from "../../../features/job-create/ui/CreateJobDialog";
import { CancelJobDialog, RetryJobDialog } from "../../../features/job-actions/ui/JobActionDialogs";
import { JobDetail } from "../../../widgets/job-detail/ui/JobDetail";
import type { SeekRequest } from "../../../widgets/job-detail/model/transcript";
import { JobList } from "../../../widgets/job-list/ui/JobList";
import { SourcePanel } from "../../../widgets/source-panel/ui/SourcePanel";
import type { SearchTarget } from "../../../widgets/workspace-search/model/target";
import { useWorkspaceSearch } from "../../../widgets/workspace-search/model/useWorkspaceSearch";
import { WorkspaceSearch } from "../../../widgets/workspace-search/ui/WorkspaceSearch";
import { useJobDetail, useJobs, useWorkspaceData } from "../model/hooks";

type MainTab = "jobs" | "search";
type DialogState =
  | { kind: "add-source" }
  | { kind: "new-job"; sourceId: string | null }
  | { kind: "cancel" }
  | { kind: "retry" }
  | null;

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function WorkspaceView({
  workspace,
  providers,
  providerState,
  onRetryProviders,
}: {
  workspace: Workspace;
  providers: Provider[];
  providerState: ProviderLoadState;
  onRetryProviders: () => void;
}) {
  const workspaceId = workspace.id;
  const data = useWorkspaceData(workspaceId);
  const jobsResource = useJobs(workspaceId);
  const search = useWorkspaceSearch(workspaceId);

  const [tab, setTab] = useState<MainTab>("jobs");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  const [added, setAdded] = useState<AddedSource | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusDetailPending = useRef(false);
  const seekNonce = useRef(0);
  const lastStatuses = useRef(new Map<string, Job["status"]>());

  const { sources, media } = data;
  const jobDetail = useJobDetail(workspaceId, selectedJobId);
  const detail: JobDetailData | null = jobDetail.detail;
  const detailId = detail?.id ?? null;
  const clearSeek = useCallback(() => setSeekRequest(null), []);

  const processableSources = useMemo(() => sources.filter(isProcessable), [sources]);
  const visibleJobs = useMemo(
    () => jobsForSource(jobsResource.jobs, sources, selectedSourceId),
    [jobsResource.jobs, sources, selectedSourceId],
  );
  const filterName = selectedSourceId
    ? (sources.find((source) => source.id === selectedSourceId)?.name ?? null)
    : null;
  const addedSource =
    added?.kind === "media"
      ? sources.find((source) => source.mediaId === added.media.id)
      : undefined;

  const sourceNameFor = (job: Job | JobDetailData | null) => {
    if (!job) return undefined;
    const id = job.sourceId ?? sources.find((source) => source.mediaId === job.mediaId)?.id;
    return sources.find((source) => source.id === id)?.name;
  };

  useEffect(() => {
    if (focusToken === 0 || !focusDetailPending.current) return;
    if (detailId && detailId === selectedJobId) {
      focusDetailPending.current = false;
      headingRef.current?.focus();
    }
  }, [focusToken, detailId, selectedJobId]);

  useEffect(() => {
    const previous = lastStatuses.current;
    for (const job of jobsResource.jobs) {
      const before = previous.get(job.id);
      if (
        before &&
        before !== job.status &&
        isActiveStatus(before) &&
        !isActiveStatus(job.status)
      ) {
        void data.refresh();
        setAnnouncement(
          `${formatLabel(job.outputFormat)} job ${STATUS_LABEL[job.status].toLowerCase()}.`,
        );
      }
      previous.set(job.id, job.status);
    }
  }, [jobsResource.jobs]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditable(event.target) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setTab("search");
      setSearchFocusToken((token) => token + 1);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function openJob(jobId: string, seconds?: number) {
    focusDetailPending.current = true;
    setFocusToken((token) => token + 1);
    setSelectedJobId(jobId);
    setTab("jobs");
    if (seconds !== undefined) {
      seekNonce.current += 1;
      setSeekRequest({ seconds, nonce: seekNonce.current });
    } else {
      setSeekRequest(null);
    }
  }

  function openSearchTarget(target: Exclude<SearchTarget, null>) {
    if (target.kind === "job") {
      const job = jobsResource.jobs.find((item) => item.id === target.jobId);
      const sourceId = job
        ? (job.sourceId ?? sources.find((source) => source.mediaId === job.mediaId)?.id)
        : undefined;
      if (selectedSourceId && sourceId !== selectedSourceId) setSelectedSourceId(null);
      openJob(target.jobId, target.seconds);
    } else {
      setSelectedSourceId(target.sourceId);
      setSelectedJobId(null);
      setSeekRequest(null);
      setTab("jobs");
    }
  }

  const selectedMedia = detail ? media.find((item) => item.id === detail.mediaId) : undefined;
  const selectedProvider = detail ? findProvider(providers, detail.provider) : undefined;

  const mainTabs = [
    { id: "jobs", label: "Jobs" },
    { id: "search", label: "Search" },
  ];

  return (
    <div className="workspace">
      <LiveRegion message={announcement} />
      <div className="workspace__title">
        <h1>{workspace.name}</h1>
        {workspace.description ? <p>{workspace.description}</p> : null}
      </div>

      {added ? (
        <Notice
          tone="success"
          title="Source added"
          actionLabel={
            added.kind === "document"
              ? "Search sources"
              : addedSource && isProcessable(addedSource)
                ? "Create a job"
                : undefined
          }
          onAction={() => {
            if (added.kind === "document") {
              setTab("search");
              setSearchFocusToken((token) => token + 1);
            } else {
              setDialog({ kind: "new-job", sourceId: addedSource?.id ?? null });
            }
            setAdded(null);
          }}
          onDismiss={() => setAdded(null)}
        >
          {added.kind === "document"
            ? `${added.source.name} is indexed as a searchable document. No job is needed.`
            : `${added.media.originalName} is ready. Create a job to transcribe and analyze it.`}
        </Notice>
      ) : null}

      <div className="layout">
        <aside className="layout__rail" aria-label="Sources">
          <SourcePanel
            sources={sources}
            state={data.status}
            error={data.error}
            selectedId={selectedSourceId}
            onRetry={() => void data.reload()}
            onSelect={setSelectedSourceId}
            onAdd={() => setDialog({ kind: "add-source" })}
            onProcess={(source) => setDialog({ kind: "new-job", sourceId: source.id })}
          />
        </aside>

        <div className="layout__main">
          <Tabs
            prefix="main"
            label="Workspace views"
            tabs={mainTabs}
            active={tab}
            onChange={(id) => setTab(id as MainTab)}
          />
          <div
            role="tabpanel"
            id={panelId("main", tab)}
            aria-labelledby={tabId("main", tab)}
            className="main-panel"
          >
            {tab === "jobs" ? (
              <div className="jobs-layout">
                <JobList
                  jobs={visibleJobs}
                  totalJobs={jobsResource.jobs.length}
                  sources={sources}
                  state={jobsResource.status}
                  error={jobsResource.error}
                  selectedJobId={selectedJobId}
                  filterName={filterName}
                  canCreate={processableSources.length > 0}
                  onRetry={() => void jobsResource.reload()}
                  onSelect={(job) => openJob(job.id)}
                  onNew={() => setDialog({ kind: "new-job", sourceId: selectedSourceId })}
                  onClearFilter={() => setSelectedSourceId(null)}
                />
                <JobDetail
                  jobId={selectedJobId}
                  detail={detail}
                  status={jobDetail.status}
                  error={jobDetail.error}
                  workspaceId={workspaceId}
                  media={selectedMedia}
                  provider={selectedProvider}
                  sourceName={sourceNameFor(detail)}
                  seekRequest={seekRequest}
                  onSeekHandled={clearSeek}
                  headingRef={headingRef}
                  onReload={() => void jobDetail.reload()}
                  onCancel={() => setDialog({ kind: "cancel" })}
                  onRetry={() => setDialog({ kind: "retry" })}
                />
              </div>
            ) : (
              <WorkspaceSearch
                workspaceName={workspace.name}
                sources={sources}
                state={search.state}
                options={search.options}
                indexing={data.indexing}
                focusToken={searchFocusToken}
                onOptionsChange={search.setOptions}
                onSearch={(query) => void search.run(query)}
                onClear={search.clear}
                onOpen={openSearchTarget}
              />
            )}
          </div>
        </div>
      </div>

      {dialog?.kind === "add-source" ? (
        <AddSourceDialog
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          limits={data.limits}
          limitsError={data.limitsError}
          onClose={() => setDialog(null)}
          onAdded={(item) => {
            setDialog(null);
            setAdded(item);
            void data.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "new-job" ? (
        <CreateJobDialog
          sources={processableSources}
          initialSourceId={dialog.sourceId}
          providers={providers}
          providerState={providerState}
          onRetryProviders={onRetryProviders}
          onClose={() => setDialog(null)}
          onCreated={(jobId, sourceId) => {
            setDialog(null);
            if (selectedSourceId && selectedSourceId !== sourceId) setSelectedSourceId(null);
            void jobsResource.reload(true);
            openJob(jobId);
          }}
        />
      ) : null}
      {dialog?.kind === "cancel" && detail ? (
        <CancelJobDialog
          job={detail}
          workspaceId={workspaceId}
          onClose={() => setDialog(null)}
          onCancelled={() => {
            setDialog(null);
            void jobsResource.reload(true);
            void jobDetail.reload(true);
          }}
        />
      ) : null}
      {dialog?.kind === "retry" && detail ? (
        <RetryJobDialog
          job={detail}
          workspaceId={workspaceId}
          provider={selectedProvider}
          onClose={() => setDialog(null)}
          onRetried={(newJobId) => {
            setDialog(null);
            void jobsResource.reload(true);
            openJob(newJobId);
          }}
        />
      ) : null}
    </div>
  );
}
