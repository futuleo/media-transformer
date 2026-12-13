import { useRef, useState } from "react";
import type { Media } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { MediaCard } from "../../../entities/media/ui/MediaCard";

export function UploadPanel({
  media,
  selectedId,
  workspaceId,
  onMedia,
}: {
  media: Media[];
  selectedId: string | null;
  workspaceId: string | null;
  onMedia: (item: Media) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<"file" | "url">("file");
  const [url, setUrl] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      onMedia(await mediaApi.uploadMedia(file, workspaceId ?? undefined));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function importUrl() {
    setUploading(true);
    setError(null);
    try {
      onMedia(
        await mediaApi.importUrl({
          url,
          workspaceId: workspaceId ?? undefined,
          rightsConfirmed,
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "YouTube import failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel__heading">
        <span>01</span>
        <h2>Source media</h2>
      </div>
      <fieldset className="upload-choice">
        <legend>Source type</legend>
        <label className={choice === "file" ? "is-active" : ""}>
          <input
            type="radio"
            name="source-type"
            value="file"
            checked={choice === "file"}
            onChange={() => setChoice("file")}
          />
          <span>
            <strong>Local file</strong>
            <small>Upload private audio or video</small>
          </span>
        </label>
        <label className={choice === "url" ? "is-active" : ""}>
          <input
            type="radio"
            name="source-type"
            value="url"
            checked={choice === "url"}
            onChange={() => setChoice("url")}
          />
          <span>
            <strong>YouTube URL</strong>
            <small>Import accessible captions</small>
          </span>
        </label>
      </fieldset>
      {choice === "url" ? (
        <div className="url-import">
          <label htmlFor="youtube-url">YouTube URL</label>
          <input
            id="youtube-url"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://youtube.com/watch?v=..."
            disabled={uploading}
          />
          <label className="rights-confirmation">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(event) => setRightsConfirmed(event.target.checked)}
              disabled={uploading}
            />
            I confirm I have the rights to use and process this content.
          </label>
          <button
            type="button"
            className="secondary-button"
            disabled={uploading || !url.trim() || !rightsConfirmed}
            onClick={() => void importUrl()}
          >
            {uploading ? "Importing…" : "Import captions"}
          </button>
        </div>
      ) : (
        <>
          <button
            className="dropzone"
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const file = event.dataTransfer.files?.[0];
              if (file) void upload(file);
            }}
          >
            <span className="dropzone__icon" aria-hidden="true">
              ＋
            </span>
            <strong>{uploading ? "Uploading…" : "Choose or drop a file"}</strong>
            <small>MP3, MP4, WAV, MOV, M4A</small>
          </button>
          <input
            ref={inputRef}
            hidden
            type="file"
            accept="audio/*,video/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = "";
            }}
          />
        </>
      )}
      {error ? <p className="inline-error">{error}</p> : null}
      {media.length ? (
        <div className="media-list">
          {media.slice(0, 4).map((item) => (
            <MediaCard
              key={item.id}
              media={item}
              selected={item.id === selectedId}
              onSelect={onMedia}
            />
          ))}
        </div>
      ) : (
        <p className="empty-text">No media uploaded yet.</p>
      )}
    </section>
  );
}
