import { useRef, useState } from "react";
import type { Media } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { MediaCard } from "../../../entities/media/ui/MediaCard";

export function UploadPanel({ media, selectedId, onMedia }: {
  media: Media[];
  selectedId: string | null;
  onMedia: (item: Media) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      onMedia(await mediaApi.uploadMedia(file));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel__heading"><span>01</span><h2>Source media</h2></div>
      <button
        className="dropzone"
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
      >
        <span className="dropzone__icon" aria-hidden="true">＋</span>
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
      {error ? <p className="inline-error">{error}</p> : null}
      {media.length ? (
        <div className="media-list">
          {media.slice(0, 4).map((item) => (
            <MediaCard key={item.id} media={item} selected={item.id === selectedId} onSelect={onMedia} />
          ))}
        </div>
      ) : <p className="empty-text">No media uploaded yet.</p>}
    </section>
  );
}
