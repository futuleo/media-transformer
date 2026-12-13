import { useEffect, useRef, useState, type RefObject } from "react";
import type { JobDetail as JobDetailData, Media, Provider } from "../../../shared/types/contracts";
import { mediaFileUrl } from "../../../shared/api/mediaApi";
import { formatDateTime, formatSeconds } from "../../../shared/lib/format";
import { downloadTextFile } from "../../../shared/lib/download";
import { describeOutput, outputDownloads, type OutputView } from "../../../shared/lib/output";
import { EmptyState, LoadingState, Notice, ProgressBar } from "../../../shared/ui/feedback";
import { panelId, tabId } from "../../../shared/lib/tabIds";
import { Tabs } from "../../../shared/ui/Tabs";
import { formatLabel, isActiveStatus, isRetryableStatus } from "../../../entities/job/model/job";
import { JobStatusBadge } from "../../../entities/job/ui/JobStatusBadge";
import { CLEANED_UP_NOTICE } from "../../../entities/source/model/source";
import { playerKind } from "../../../entities/media/model/media";
import { ProviderBadge } from "../../../entities/provider/ui/ProviderBadge";
import { segmentAt, type SeekRequest } from "../model/transcript";
import { MediaPlayer } from "./MediaPlayer";

type DetailTab = "output" | "transcript" | "evidence";
const TAB_PREFIX = "job-detail";

export function JobDetail({
  jobId,
  detail,
  status,
  error,
  workspaceId,
  media,
  provider,
  sourceName,
  seekRequest,
  onSeekHandled,
  headingRef,
  onReload,
  onCancel,
  onRetry,
  onDelete,
}: {
  jobId: string | null;
  detail: JobDetailData | null;
  status: "loading" | "ready" | "error";
  error: string | null;
  workspaceId: string;
  media: Media | undefined;
  provider: Provider | undefined;
  sourceName?: string;
  seekRequest: SeekRequest | null;
  onSeekHandled: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onReload: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  if (!jobId) {
    return (
      <section className="panel detail" aria-labelledby="detail-title">
        <h2 id="detail-title" ref={headingRef} tabIndex={-1} className="sr-only">
          Job details
        </h2>
        <EmptyState title="Select an outcome">
          Choose a job to review its progress, transcript, and evidence-backed output.
        </EmptyState>
      </section>
    );
  }
  if (!detail) {
    return (
      <section
        className="panel detail"
        aria-labelledby="detail-title"
        aria-busy={status === "loading"}
      >
        <h2 id="detail-title" ref={headingRef} tabIndex={-1} className="sr-only">
          Job details
        </h2>
        {status === "error" ? (
          <Notice
            tone="error"
            title="Outcome details could not be loaded"
            actionLabel="Retry"
            onAction={onReload}
          >
            {error}
          </Notice>
        ) : (
          <LoadingState label="Loading outcome details…" />
        )}
      </section>
    );
  }
  return (
    <JobDetailContent
      key={`${detail.id}:${detail.mediaId}`}
      detail={detail}
      refreshFailed={status === "error" ? error : null}
      workspaceId={workspaceId}
      media={media}
      provider={provider}
      sourceName={sourceName}
      seekRequest={seekRequest}
      onSeekHandled={onSeekHandled}
      headingRef={headingRef}
      onReload={onReload}
      onCancel={onCancel}
      onRetry={onRetry}
      onDelete={onDelete}
    />
  );
}

function SeekButton({
  seconds,
  canSeek,
  label,
  onSeek,
}: {
  seconds: number;
  canSeek: boolean;
  label?: string;
  onSeek: (seconds: number) => void;
}) {
  const text = formatSeconds(seconds);
  if (!canSeek) return <span className="timestamp">{text}</span>;
  return (
    <button
      type="button"
      className="timestamp timestamp--button"
      aria-label={label ?? `Play from ${text}`}
      onClick={() => onSeek(seconds)}
    >
      {text}
    </button>
  );
}

function JobDetailContent({
  detail,
  refreshFailed,
  workspaceId,
  media,
  provider,
  sourceName,
  seekRequest,
  onSeekHandled,
  headingRef,
  onReload,
  onCancel,
  onRetry,
  onDelete,
}: {
  detail: JobDetailData;
  refreshFailed: string | null;
  workspaceId: string;
  media: Media | undefined;
  provider: Provider | undefined;
  sourceName?: string;
  seekRequest: SeekRequest | null;
  onSeekHandled: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onReload: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const [tab, setTab] = useState<DetailTab>("output");
  const [highlightedSegment, setHighlightedSegment] = useState<string | null>(null);
  const playerRef = useRef<HTMLMediaElement | null>(null);
  const handledSeek = useRef<number | null>(null);
  const kind = playerKind(media);
  const canSeek = kind !== null && media?.fileStatus !== "deleted";
  const active = isActiveStatus(detail.status);
  const percent = Math.round(detail.progress * 100);
  const evidenceIds = new Set(detail.evidence.map((item) => item.id));
  const outputView = describeOutput(detail.output, evidenceIds);
  const downloads = outputDownloads(
    detail.id,
    `${formatLabel(detail.outputFormat)}${sourceName ? ` · ${sourceName}` : ""}`,
    detail.output,
    evidenceIds,
  );

  function seek(seconds: number, play: boolean) {
    const player = playerRef.current;
    if (!player) return;
    player.currentTime = seconds;
    if (play) void player.play().catch(() => undefined);
  }

  // Search results ask to open at a timestamp: show the transcript, highlight, and cue the player.
  useEffect(() => {
    if (!seekRequest || handledSeek.current === seekRequest.nonce) return;
    handledSeek.current = seekRequest.nonce;
    setTab("transcript");
    const segment = segmentAt(detail.segments, seekRequest.seconds);
    if (segment) setHighlightedSegment(segment.id);
    seek(seekRequest.seconds, false);
    onSeekHandled();
  }, [seekRequest, detail.segments, onSeekHandled]);

  useEffect(() => {
    if (tab !== "transcript" || !highlightedSegment) return;
    document
      .getElementById(`segment-${highlightedSegment}`)
      ?.scrollIntoView({ block: "center", behavior: "auto" });
  }, [tab, highlightedSegment]);

  const tabs = [
    { id: "output", label: "Output" },
    { id: "transcript", label: "Transcript", count: detail.segments.length },
    { id: "evidence", label: "Evidence", count: detail.evidence.length },
  ];

  return (
    <section className="panel detail" aria-labelledby="detail-title">
      <div className="detail__head">
        <div>
          <h2 id="detail-title" ref={headingRef} tabIndex={-1}>
            {formatLabel(detail.outputFormat)}
            {sourceName ? ` · ${sourceName}` : ""}
          </h2>
          <p className="detail__goal">{detail.goal}</p>
          <p className="detail__meta">
            <JobStatusBadge status={detail.status} />
            {provider ? <ProviderBadge provider={provider} /> : null}
            <span>{detail.provider}</span>
            <span>Started {formatDateTime(detail.createdAt)}</span>
          </p>
        </div>
        <div className="detail__actions">
          {active ? (
            <button type="button" className="button button--danger" onClick={onCancel}>
              Cancel outcome
            </button>
          ) : null}
          {isRetryableStatus(detail.status) ? (
            <button type="button" className="button button--primary" onClick={onRetry}>
              Retry outcome
            </button>
          ) : null}
          {!active ? (
            <button type="button" className="button button--secondary" onClick={onDelete}>
              Delete
            </button>
          ) : null}
        </div>
      </div>

      {refreshFailed ? (
        <Notice tone="warning" title="Live updates paused" actionLabel="Retry" onAction={onReload}>
          {refreshFailed} Showing the last known state.
        </Notice>
      ) : null}

      {active ? (
        <div className="stages">
          <ProgressBar value={detail.progress} label="Outcome progress" />
          <p>{detail.status === "queued" ? "Waiting to start" : `${percent}% complete`}</p>
          <ul className="stage-list">
            {Object.entries(detail.stages).map(([name, stage]) => (
              <li key={name}>
                <span>{name.replace(/[_-]/g, " ")}</span>
                <span className={`stage stage--${stage.status}`}>{stage.status}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {detail.status === "failed" ? (
        <Notice
          tone="error"
          title="This outcome failed"
          actionLabel="Retry outcome"
          onAction={onRetry}
        >
          {detail.error ?? "No error detail was recorded."} Retrying creates a new job with the same
          settings.
        </Notice>
      ) : null}
      {detail.status === "cancelled" ? (
        <Notice tone="warning" title="This outcome was cancelled">
          Partial results are not kept. Retry to run it again.
        </Notice>
      ) : null}

      {media?.fileStatus === "deleted" ? (
        <Notice tone="info" title="Original media cleaned up">
          {CLEANED_UP_NOTICE}
        </Notice>
      ) : media && kind ? (
        <div className="player-wrap">
          <MediaPlayer
            key={media.id}
            kind={kind}
            src={mediaFileUrl(media.id, workspaceId)}
            label={`Playback: ${media.originalName}`}
            playerRef={playerRef}
          />
        </div>
      ) : (
        <p className="hint">
          This source has no audio or video to play, so timestamps are shown as text.
        </p>
      )}

      <Tabs
        prefix={TAB_PREFIX}
        label="Outcome results"
        tabs={tabs}
        active={tab}
        onChange={(id) => setTab(id as DetailTab)}
      />

      <div
        role="tabpanel"
        id={panelId(TAB_PREFIX, tab)}
        aria-labelledby={tabId(TAB_PREFIX, tab)}
        tabIndex={0}
        className="tabpanel"
      >
        {tab === "output" ? (
          <OutputPanel
            detail={detail}
            view={outputView}
            downloads={downloads}
            active={active}
            canSeek={canSeek}
            onSeek={(seconds) => seek(seconds, true)}
          />
        ) : null}
        {tab === "transcript" ? (
          <ul className="transcript">
            {detail.segments.length === 0 ? (
              <li>
                <EmptyState title="No transcript yet">
                  {active
                    ? "The transcript appears as soon as transcription finishes."
                    : "This outcome did not produce a transcript."}
                </EmptyState>
              </li>
            ) : null}
            {detail.segments.map((segment) => (
              <li
                key={segment.id}
                id={`segment-${segment.id}`}
                className={segment.id === highlightedSegment ? "segment is-highlighted" : "segment"}
              >
                <SeekButton
                  seconds={segment.startSeconds}
                  canSeek={canSeek}
                  onSeek={(seconds) => {
                    setHighlightedSegment(segment.id);
                    seek(seconds, true);
                  }}
                />
                <p>
                  {segment.speaker ? <strong>{segment.speaker}: </strong> : null}
                  {segment.text}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        {tab === "evidence" ? (
          <ul className="evidence-list">
            {detail.evidence.length === 0 ? (
              <li>
                <EmptyState title="No evidence yet">
                  Evidence excerpts are created together with the output.
                </EmptyState>
              </li>
            ) : null}
            {detail.evidence.map((item) => (
              <li key={item.id} className="evidence">
                <div className="evidence__time">
                  <SeekButton
                    seconds={item.startSeconds}
                    canSeek={canSeek}
                    onSeek={(seconds) => seek(seconds, true)}
                  />
                  <span>to {formatSeconds(item.endSeconds)}</span>
                  <span>Confidence {Math.round(item.confidence * 100)}%</span>
                </div>
                <blockquote>{item.excerpt}</blockquote>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function OutputPanel({
  detail,
  view,
  downloads,
  active,
  canSeek,
  onSeek,
}: {
  detail: JobDetailData;
  view: OutputView | null;
  downloads: ReturnType<typeof outputDownloads>;
  active: boolean;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
}) {
  if (view) {
    return (
      <div className="output">
        <div className="output__toolbar" role="group" aria-label="Download output">
          {downloads.map((item) => (
            <button
              key={item.filename}
              type="button"
              className="button button--secondary button--small"
              onClick={() => downloadTextFile(item.filename, item.mimeType, item.content)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {view.kind === "unverified" ? (
          <Notice tone="warning" title="Evidence not fully verified">
            {view.unverifiedCount === 1 ? "1 section has" : `${view.unverifiedCount} sections have`}{" "}
            missing or unknown evidence references. The generated output is shown below, but treat
            those sections as unverified.
          </Notice>
        ) : null}
        {view.kind === "raw" ? (
          <>
            <Notice tone="info" title="Showing the raw output">
              This output is not in the standard sections format, so it is shown as received.
            </Notice>
            <pre className="output__raw" tabIndex={0} aria-label="Raw output (JSON)">
              {view.text}
            </pre>
          </>
        ) : (
          view.sections.map((section, index) => {
            const missing = "missing_evidence_ids" in section ? section.missing_evidence_ids : [];
            return (
              <article key={`${index}:${section.title}`} className="output__section">
                <h3>{section.title}</h3>
                <p>{section.content}</p>
                <p className="output__evidence">
                  <span>Evidence</span>
                  {section.evidence_ids.map((id, position) => {
                    const item = detail.evidence.find((entry) => entry.id === id);
                    return item ? (
                      <SeekButton
                        key={`${position}:${id}`}
                        seconds={item.startSeconds}
                        canSeek={canSeek}
                        onSeek={onSeek}
                        label={`Play evidence from ${formatSeconds(item.startSeconds)}`}
                      />
                    ) : null;
                  })}
                  {missing.length > 0 || section.evidence_ids.length === 0 ? (
                    <span className="output__unverified">
                      {missing.length > 0
                        ? `${missing.length} reference${missing.length === 1 ? "" : "s"} not found`
                        : "No evidence references"}
                    </span>
                  ) : null}
                </p>
              </article>
            );
          })
        )}
      </div>
    );
  }
  if (active) {
    return (
      <EmptyState title="Output is being generated">
        It appears here when the job completes. This page updates automatically.
      </EmptyState>
    );
  }
  return (
    <EmptyState title="No output">
      {detail.status === "completed"
        ? "The outcome completed without generating output."
        : "No output was produced. Retry the outcome to generate it."}
    </EmptyState>
  );
}
