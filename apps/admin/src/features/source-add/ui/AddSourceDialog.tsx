import { useState } from "react";
import type { Media, MediaLimits, Source } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { formatBytes } from "../../../shared/lib/format";
import { Dialog } from "../../../shared/ui/Dialog";
import { Notice } from "../../../shared/ui/feedback";
import { limitCopy } from "../../../entities/media/model/media";
import {
  PDF_ACCEPT,
  UPLOAD_ACCEPT,
  describeImportError,
  validateYouTubeUrl,
} from "../model/importUrl";

type Choice = "file" | "url" | "text" | "pdf";

/** Media imports create a job-ready source; text and PDF imports are searchable document sources. */
export type AddedSource = { kind: "media"; media: Media } | { kind: "document"; source: Source };

const CHOICES: { id: Choice; title: string; hint: string }[] = [
  { id: "file", title: "Local file", hint: "Audio, video, text, Markdown, CSV, or JSON" },
  { id: "url", title: "YouTube URL", hint: "Imports the video’s captions, not the video file" },
  { id: "text", title: "Text", hint: "Paste authorized text" },
  { id: "pdf", title: "PDF", hint: "Extracts and indexes pages" },
];

const SUBMIT_LABEL: Record<Choice, [idle: string, busy: string]> = {
  file: ["Upload file", "Uploading…"],
  url: ["Import captions", "Importing…"],
  text: ["Add text source", "Indexing…"],
  pdf: ["Add PDF", "Indexing…"],
};

export function AddSourceDialog({
  workspaceId,
  workspaceName,
  limits,
  limitsError,
  onClose,
  onAdded,
}: {
  workspaceId: string;
  workspaceName: string;
  limits: MediaLimits | null;
  limitsError: string | null;
  onClose: () => void;
  onAdded: (added: AddedSource) => void;
}) {
  const [choice, setChoice] = useState<Choice>("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [urlTouched, setUrlTouched] = useState(false);
  const [textName, setTextName] = useState("");
  const [text, setText] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const urlError = choice === "url" ? validateYouTubeUrl(url) : null;
  const canSubmit =
    choice === "file"
      ? Boolean(file)
      : choice === "url"
        ? !urlError && rightsConfirmed
        : choice === "text"
          ? Boolean(textName.trim() && text.trim()) && rightsConfirmed
          : Boolean(file) && rightsConfirmed;

  function select(next: Choice) {
    setChoice(next);
    setFile(null);
    setError(null);
  }

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (choice === "file" && file) {
        onAdded({ kind: "media", media: await mediaApi.uploadMedia(file, workspaceId) });
      } else if (choice === "url") {
        const media = await mediaApi.importUrl({ url: url.trim(), workspaceId, rightsConfirmed });
        onAdded({ kind: "media", media });
      } else if (choice === "text") {
        const source = await mediaApi.createTextSource(workspaceId, {
          name: textName.trim(),
          text,
          rightsConfirmed,
        });
        onAdded({ kind: "document", source });
      } else if (file) {
        onAdded({
          kind: "document",
          source: await mediaApi.uploadPdfSource(workspaceId, file, rightsConfirmed),
        });
      }
    } catch (cause) {
      setError(describeImportError(cause, "Could not add the source."));
      setBusy(false);
    }
  }

  const [idleLabel, busyLabel] = SUBMIT_LABEL[choice];

  return (
    <Dialog
      title="Add source"
      description={`Add media or a document to ${workspaceName}. Files stay on this machine.`}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button
            type="button"
            className="button button--secondary"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className="button button--primary" disabled={busy || !canSubmit}>
            {busy ? busyLabel : idleLabel}
          </button>
        </>
      }
    >
      <fieldset className="choice-group" disabled={busy}>
        <legend>Source type</legend>
        {CHOICES.map((item) => (
          <label key={item.id} className={`choice ${choice === item.id ? "is-selected" : ""}`}>
            <input
              type="radio"
              name="source-type"
              checked={choice === item.id}
              onChange={() => select(item.id)}
            />
            <span>
              <strong>{item.title}</strong>
              <small>{item.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>

      {choice === "file" || choice === "pdf" ? (
        <div className="stack">
          <div
            className={`dropzone ${dragging ? "is-dragging" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const dropped = event.dataTransfer.files?.[0];
              if (dropped) setFile(dropped);
            }}
          >
            <label htmlFor="source-file">
              {choice === "pdf" ? "Choose a PDF or drop it here" : "Choose a file or drop it here"}
            </label>
            <input
              key={choice}
              id="source-file"
              type="file"
              accept={choice === "pdf" ? PDF_ACCEPT : UPLOAD_ACCEPT}
              data-autofocus
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            {file ? (
              <p className="dropzone__selected" role="status">
                Selected: <strong>{file.name}</strong> ({formatBytes(file.size)})
              </p>
            ) : null}
          </div>
          {choice === "file" ? (
            limits ? (
              <p className="hint capacity-note">{limitCopy(limits)}</p>
            ) : limitsError ? (
              <Notice tone="error" title="Retained media limit unavailable">
                {limitsError}
              </Notice>
            ) : null
          ) : null}
          {choice === "pdf" ? (
            <label className="check">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(event) => setRightsConfirmed(event.target.checked)}
              />
              <span>I confirm this PDF is authorized for use in this workspace.</span>
            </label>
          ) : null}
        </div>
      ) : choice === "text" ? (
        <div className="stack">
          <div className="field">
            <label htmlFor="source-text-name">Source name</label>
            <input
              id="source-text-name"
              value={textName}
              placeholder="Internal briefing"
              data-autofocus
              onChange={(event) => setTextName(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="source-text">Text</label>
            <textarea
              id="source-text"
              rows={8}
              value={text}
              placeholder="Paste or type source text"
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(event) => setRightsConfirmed(event.target.checked)}
            />
            <span>I confirm this text is authorized for use in this workspace.</span>
          </label>
        </div>
      ) : (
        <div className="stack">
          <div className="field">
            <label htmlFor="source-url">YouTube URL</label>
            <input
              id="source-url"
              type="url"
              inputMode="url"
              value={url}
              placeholder="https://youtube.com/watch?v=…"
              data-autofocus
              aria-invalid={urlTouched && Boolean(urlError)}
              aria-describedby={urlTouched && urlError ? "source-url-error" : undefined}
              onChange={(event) => setUrl(event.target.value)}
              onBlur={() => setUrlTouched(true)}
            />
            {urlTouched && urlError ? (
              <p className="field__error" id="source-url-error">
                {urlError}
              </p>
            ) : null}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(event) => setRightsConfirmed(event.target.checked)}
            />
            <span>I confirm I have the rights to use and process this content.</span>
          </label>
          <p className="hint">
            The server contacts YouTube to fetch captions for this URL. Nothing is sent to an AI
            provider until you start a job.
          </p>
        </div>
      )}

      {error ? (
        <Notice tone="error" title="Could not add source">
          {error}
        </Notice>
      ) : null}
    </Dialog>
  );
}
