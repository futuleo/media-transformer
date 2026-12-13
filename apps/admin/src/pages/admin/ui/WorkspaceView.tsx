import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Job,
  JobDetail as JobDetailData,
  Provider,
  Source,
  Workspace,
} from "../../../shared/types/contracts";
import type { WorkspaceViewId } from "../../../shared/lib/route";
import { LiveRegion, Notice } from "../../../shared/ui/feedback";
import {
  STATUS_LABEL,
  countJobsBySource,
  formatLabel,
  isActiveStatus,
  jobSourceLabel,
  sortJobsNewestFirst,
} from "../../../entities/job/model/job";
import { findProvider } from "../../../entities/provider/model/provider";
import { AddSourceDialog, type AddedSource } from "../../../features/source-add/ui/AddSourceDialog";
import {
  CreateOutcomeWizard,
  type ProviderLoadState,
  type SourceSelection,
} from "../../../features/outcome-create/ui/CreateOutcomeWizard";
import {
  CancelJobDialog,
  DeleteJobDialog,
  RetryJobDialog,
} from "../../../features/job-actions/ui/JobActionDialogs";
import {
  RemoveSourceDialog,
  RenameSourceDialog,
} from "../../../features/source-manage/ui/SourceDialogs";
import { JobDetail } from "../../../widgets/job-detail/ui/JobDetail";
import type { SeekRequest } from "../../../widgets/job-detail/model/transcript";
import { JobList } from "../../../widgets/job-list/ui/JobList";
import { SourceLibrary } from "../../../widgets/source-library/ui/SourceLibrary";
import type { SearchTarget } from "../../../widgets/workspace-search/model/target";
import { useWorkspaceSearch } from "../../../widgets/workspace-search/model/useWorkspaceSearch";
import { WorkspaceSearch } from "../../../widgets/workspace-search/ui/WorkspaceSearch";
import { useJobDetail, useJobs, useWorkspaceData } from "../model/hooks";

type DialogState =
  | { kind: "add-source"; forWizard: boolean }
  | { kind: "rename-source"; source: Source }
  | { kind: "remove-source"; source: Source }
  | { kind: "cancel" }
  | { kind: "retry" }
  | { kind: "delete" }
  | null;

const VIEW_TITLE: Record<WorkspaceViewId, string> = {
  sources: "Sources",
  outcomes: "Outcomes",
  new: "New outcome",
  search: "Search",
};
const VIEW_SUMMARY: Record<WorkspaceViewId, string> = {
  sources:
    "Everything you have imported. Add, rename, or remove sources here; build outcomes from them on the Outcomes page.",
  outcomes: "Transcripts, summaries, and other results generated from your sources.",
  new: "Choose one or more sources, describe what to produce, and pick a provider.",
  search: "Find evidence across transcripts and documents in this workspace.",
};

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function WorkspaceView({
  workspace,
  view,
  selectedJobId,
  onRoute,
  providers,
  providerState,
  onRetryProviders,
}: {
  workspace: Workspace;
  view: WorkspaceViewId;
  /** Outcome selected by the URL; null when none. */
  selectedJobId: string | null;
  onRoute: (next: { view: WorkspaceViewId; jobId?: string | null }, replace?: boolean) => void;
  providers: Provider[];
  providerState: ProviderLoadState;
  onRetryProviders: () => void;
}) {
  const workspaceId = workspace.id;
  const data = useWorkspaceData(workspaceId);
  const jobsResource = useJobs(workspaceId);
  const search = useWorkspaceSearch(workspaceId);

  const [dialog, setDialog] = useState<DialogState>(null);
  const onNavigate = useCallback((next: WorkspaceViewId) => onRoute({ view: next }), [onRoute]);
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  const [added, setAdded] = useState<AddedSource | null>(null);
  const [pendingImportMediaId, setPendingImportMediaId] = useState<string | null>(null);
  const [selection, setSelection] = useState<SourceSelection | null>(null);
  const [highlightedSourceId, setHighlightedSourceId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const headingRef = useRef<HTMLHeadingElement>(null);
  const viewHeadingRef = useRef<HTMLHeadingElement>(null);
  const firstView = useRef(true);
  const selectionNonce = useRef(0);
  const focusDetailPending = useRef(false);
  const seekNonce = useRef(0);
  const lastStatuses = useRef(new Map<string, Job["status"]>());

  const { sources, media } = data;
  const jobDetail = useJobDetail(workspaceId, selectedJobId);
  const detail: JobDetailData | null = jobDetail.detail;
  const detailId = detail?.id ?? null;
  const clearSeek = useCallback(() => setSeekRequest(null), []);
  const clearSelection = useCallback(() => setSelection(null), []);

  const outcomeCounts = useMemo(
    () => countJobsBySource(jobsResource.jobs, sources),
    [jobsResource.jobs, sources],
  );
  const visibleJobs = useMemo(() => sortJobsNewestFirst(jobsResource.jobs), [jobsResource.jobs]);

  const sourceNameFor = (job: Job | JobDetailData | null) =>
    job ? jobSourceLabel(job, sources) : undefined;

  // The dialog opener is gone after a delete, so focus would otherwise fall back to <body>.
  function focusViewHeading() {
    window.setTimeout(() => viewHeadingRef.current?.focus(), 0);
  }

  // Move focus to the new view's heading (or the search field) when navigating.
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    if (view !== "sources") setHighlightedSourceId(null);
    if (view !== "outcomes") focusDetailPending.current = false;
    if (view === "search") setSearchFocusToken((token) => token + 1);
    else if (!focusDetailPending.current) viewHeadingRef.current?.focus();
  }, [view]);

  // After importing from the wizard, select the new source as soon as it appears in the list.
  useEffect(() => {
    if (!pendingImportMediaId) return;
    const imported = sources.find((source) => source.mediaId === pendingImportMediaId);
    if (!imported) return;
    selectionNonce.current += 1;
    setSelection({ sourceId: imported.id, nonce: selectionNonce.current });
    setPendingImportMediaId(null);
  }, [pendingImportMediaId, sources]);

  useEffect(() => {
    if (jobDetail.status === "error") focusDetailPending.current = false;
  }, [jobDetail.status]);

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
          `${formatLabel(job.outputFormat)} outcome ${STATUS_LABEL[job.status].toLowerCase()}.`,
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
      if (view === "search") setSearchFocusToken((token) => token + 1);
      else onNavigate("search");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [view, onNavigate]);

  function openJob(jobId: string, seconds?: number, mediaId?: string) {
    focusDetailPending.current = true;
    setFocusToken((token) => token + 1);
    onRoute({ view: "outcomes", jobId });
    if (seconds !== undefined) {
      seekNonce.current += 1;
      setSeekRequest({ seconds, mediaId, nonce: seekNonce.current });
    } else {
      setSeekRequest(null);
    }
  }

  function openSearchTarget(target: Exclude<SearchTarget, null>) {
    if (target.kind === "job") {
      openJob(target.jobId, target.seconds, target.mediaId);
    } else {
      setHighlightedSourceId(target.sourceId);
      onNavigate("sources");
    }
  }

  function startNewOutcome() {
    onNavigate("new");
  }

  const selectedMedia = detail ? media.find((item) => item.id === detail.mediaId) : undefined;
  const selectedMediaItems = detail
    ? media.filter(
        (item) => item.id === detail.mediaId || (detail.mediaIds?.includes(item.id) ?? false),
      )
    : [];
  const selectedProvider = detail ? findProvider(providers, detail.provider) : undefined;

  const addedAction = added?.kind === "document" ? "Search sources" : undefined;

  return (
    <div className="workspace">
      <LiveRegion message={announcement} />
      <div className="workspace__title">
        <p className="eyebrow">{workspace.name}</p>
        <h1 ref={viewHeadingRef} tabIndex={-1}>
          {VIEW_TITLE[view]}
        </h1>
        <p>{VIEW_SUMMARY[view]}</p>
        {view === "outcomes" ? (
          <button
            type="button"
            className="button button--primary workspace__action"
            onClick={startNewOutcome}
          >
            New outcome
          </button>
        ) : null}
      </div>

      {added && view !== "new" ? (
        <Notice
          tone="success"
          title="Source added"
          actionLabel={addedAction}
          onAction={() => {
            onNavigate("search");
            setAdded(null);
          }}
          onDismiss={() => setAdded(null)}
        >
          {added.kind === "document"
            ? `${added.source.name} is indexed as a searchable document. No outcome is needed.`
            : `${added.media.originalName} is in your library. Choose it in New outcome on the Outcomes page to transcribe and analyze it.`}
        </Notice>
      ) : null}

      {view === "sources" ? (
        <SourceLibrary
          sources={sources}
          state={data.status}
          error={data.error}
          outcomeCounts={outcomeCounts}
          highlightedId={highlightedSourceId}
          onRetry={() => void data.reload()}
          onAdd={() => setDialog({ kind: "add-source", forWizard: false })}
          onRename={(source) => setDialog({ kind: "rename-source", source })}
          onRemove={(source) => setDialog({ kind: "remove-source", source })}
        />
      ) : null}

      {view === "outcomes" ? (
        <div className="jobs-layout">
          <JobList
            jobs={visibleJobs}
            totalJobs={jobsResource.jobs.length}
            sources={sources}
            state={jobsResource.status}
            error={jobsResource.error}
            selectedJobId={selectedJobId}
            onRetry={() => void jobsResource.reload()}
            onSelect={(job) => openJob(job.id)}
          />
          <JobDetail
            jobId={selectedJobId}
            detail={detail}
            status={jobDetail.status}
            error={jobDetail.error}
            workspaceId={workspaceId}
            media={selectedMedia}
            mediaItems={selectedMediaItems}
            provider={selectedProvider}
            sourceName={sourceNameFor(detail)}
            seekRequest={seekRequest}
            onSeekHandled={clearSeek}
            headingRef={headingRef}
            onReload={() => void jobDetail.reload()}
            onCancel={() => setDialog({ kind: "cancel" })}
            onRetry={() => setDialog({ kind: "retry" })}
            onDelete={() => setDialog({ kind: "delete" })}
          />
        </div>
      ) : null}

      {view === "new" ? (
        <CreateOutcomeWizard
          sources={sources}
          sourcesState={data.status}
          sourcesError={data.error}
          onRetrySources={() => void data.reload()}
          selection={selection}
          onSelectionConsumed={clearSelection}
          providers={providers}
          providerState={providerState}
          onRetryProviders={onRetryProviders}
          onImport={() => setDialog({ kind: "add-source", forWizard: true })}
          onCancel={() => onNavigate("outcomes")}
          onCreated={(jobId) => {
            void jobsResource.reload(true);
            openJob(jobId);
          }}
        />
      ) : null}

      {view === "search" ? (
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
      ) : null}

      {dialog?.kind === "add-source" ? (
        <AddSourceDialog
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          limits={data.limits}
          limitsError={data.limitsError}
          onClose={() => setDialog(null)}
          onAdded={(item) => {
            const forWizard = dialog.forWizard;
            setDialog(null);
            if (!forWizard) setAdded(item);
            else if (item.kind === "media") setPendingImportMediaId(item.media.id);
            else {
              setAnnouncement(
                `${item.source.name} was added as a searchable document. Documents cannot be used to create outcomes.`,
              );
            }
            void data.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "rename-source" ? (
        <RenameSourceDialog
          source={dialog.source}
          onClose={() => setDialog(null)}
          onRenamed={() => {
            setDialog(null);
            void data.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "remove-source" ? (
        <RemoveSourceDialog
          source={dialog.source}
          outcomeCount={outcomeCounts.get(dialog.source.id) ?? 0}
          onClose={() => setDialog(null)}
          onRemoved={() => {
            setDialog(null);
            focusViewHeading();
            void data.refresh();
            void jobsResource.reload(true);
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
      {dialog?.kind === "delete" && detail ? (
        <DeleteJobDialog
          job={detail}
          workspaceId={workspaceId}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            onRoute({ view: "outcomes" }, true);
            focusViewHeading();
            void jobsResource.reload(true);
            void data.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
