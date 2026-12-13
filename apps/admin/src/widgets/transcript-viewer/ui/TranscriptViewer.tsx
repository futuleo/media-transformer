import { useRef, useState } from "react";
import type { JobDetail, TranscriptSegment } from "../../../shared/types/contracts";
import { API_URL } from "../../../shared/api/mediaApi";
import { formatSeconds } from "../../../shared/lib/format";
import { parseOutputSections } from "../../../shared/lib/output";

export function TranscriptViewer({
  detail,
  onCancel,
  onRetry,
  busy,
  externalProvider,
  externalTrafficAcknowledged,
  providerHost,
  onExternalTrafficAcknowledged,
}: {
  detail: JobDetail;
  onCancel: () => void;
  onRetry: () => void;
  busy: boolean;
  externalProvider: boolean;
  externalTrafficAcknowledged: boolean;
  providerHost?: string;
  onExternalTrafficAcknowledged: (value: boolean) => void;
}) {
  const playerRef = useRef<HTMLAudioElement>(null);
  const [activeSegment, setActiveSegment] = useState<string | null>(null);

  function seek(segment: TranscriptSegment) {
    setActiveSegment(segment.id);
    const player = playerRef.current;
    if (player) {
      player.currentTime = segment.startSeconds;
      void player.play();
    }
  }

  const sections = parseOutputSections(
    detail.output,
    new Set(detail.evidence.map((item) => item.id)),
  );

  return (
    <section className="detail-panel">
      <header className="detail-header">
        <div>
          <span className={`status status--${detail.status}`}>{detail.status}</span>
          <h2>{detail.outputFormat} output</h2>
        </div>
        <div className="detail-actions">
          {detail.status === "queued" || detail.status === "running" ? (
            <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
          ) : null}
          {detail.status === "failed" || detail.status === "cancelled" ? (
            <button
              className="secondary-button"
              type="button"
              onClick={onRetry}
              disabled={busy || (externalProvider && !externalTrafficAcknowledged)}
            >
              Retry
            </button>
          ) : null}
        </div>
      </header>

      {externalProvider && (detail.status === "failed" || detail.status === "cancelled") ? (
        <label className="rights-confirmation external-confirmation detail-external-confirmation">
          <input
            type="checkbox"
            checked={externalTrafficAcknowledged}
            onChange={(event) => onExternalTrafficAcknowledged(event.target.checked)}
            disabled={busy}
          />
          Acknowledge retry traffic to {providerHost ?? "the external provider endpoint"}.
        </label>
      ) : null}

      {detail.error ? <p className="inline-error">{detail.error}</p> : null}
      {detail.status === "queued" || detail.status === "running" ? (
        <div className="in-progress">
          <span className="spinner" aria-hidden="true" />
          <div>
            <strong>Processing media</strong>
            <small>{Math.round(detail.progress * 100)}% complete</small>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label="Job progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(detail.progress * 100)}
          >
            <span style={{ width: `${detail.progress * 100}%` }} />
          </div>
        </div>
      ) : null}

      <audio
        ref={playerRef}
        className="media-player"
        controls
        preload="metadata"
        src={`${API_URL}/media/${detail.mediaId}/file?workspaceId=${encodeURIComponent(detail.workspaceId ?? "")}`}
      />

      <div className="detail-grid">
        <article className="transcript-card">
          <div className="section-title">
            <h3>Transcript</h3>
            <span>{detail.segments.length}</span>
          </div>
          {detail.segments.length ? (
            <div className="transcript-list">
              {detail.segments.map((segment) => (
                <button
                  key={segment.id}
                  type="button"
                  className={activeSegment === segment.id ? "is-active" : ""}
                  onClick={() => seek(segment)}
                  aria-label={`Seek to ${formatSeconds(segment.startSeconds)}: ${segment.text}`}
                >
                  <time>{formatSeconds(segment.startSeconds)}</time>
                  <span>{segment.text}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="empty-state">Transcript will appear when available.</p>
          )}
        </article>

        <article className="output-card">
          <div className="section-title">
            <h3>Evidence output</h3>
            <span>{detail.evidence.length}</span>
          </div>
          {sections.length ? (
            <div className="output-sections">
              {sections.map((section, index) => (
                <section key={`${section.title}-${index}`}>
                  <h4>{section.title ?? `Section ${index + 1}`}</h4>
                  <p>{section.content ?? ""}</p>
                  {section.evidence_ids?.length ? (
                    <div className="evidence-links">
                      {section.evidence_ids.map((id) => {
                        const evidence = detail.evidence.find((item) => item.id === id);
                        return evidence ? (
                          <button
                            type="button"
                            key={id}
                            onClick={() =>
                              seek({
                                id: evidence.id,
                                mediaId: evidence.mediaId,
                                startSeconds: evidence.startSeconds,
                                endSeconds: evidence.endSeconds,
                                text: evidence.excerpt,
                              })
                            }
                            aria-label={`Seek to evidence at ${formatSeconds(evidence.startSeconds)}: ${evidence.excerpt}`}
                          >
                            {formatSeconds(evidence.startSeconds)} · Evidence
                          </button>
                        ) : null;
                      })}
                    </div>
                  ) : null}
                </section>
              ))}
            </div>
          ) : detail.output ? (
            <div className="output-sections">
              <section>
                <h4>Malformed provider output</h4>
                <p>
                  The provider response did not contain a valid sections array. Retry the job or
                  reconfigure the provider.
                </p>
              </section>
            </div>
          ) : (
            <p className="empty-state">Output will appear when generation completes.</p>
          )}
        </article>
      </div>
    </section>
  );
}
