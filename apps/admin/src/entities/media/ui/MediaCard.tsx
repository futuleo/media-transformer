import type { Media } from "../../../shared/types/contracts";

export function MediaCard({
  media,
  selected,
  onSelect,
}: {
  media: Media;
  selected: boolean;
  onSelect: (media: Media) => void;
}) {
  return (
    <button
      className={`media-card ${selected ? "is-selected" : ""}`}
      type="button"
      onClick={() => onSelect(media)}
    >
      <span className="media-card__icon" aria-hidden="true">
        ♪
      </span>
      <span>
        <strong>{media.originalName}</strong>
        <small>
          {media.durationSeconds ? `${Math.round(media.durationSeconds)} sec · ` : ""}
          {media.contentType ?? "Media"}
        </small>
      </span>
    </button>
  );
}
