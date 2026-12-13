import { useState, type RefObject } from "react";
import { Notice } from "../../../shared/ui/feedback";
import type { PlayerKind } from "../../../entities/media/model/media";

export function MediaPlayer({
  kind,
  src,
  label,
  playerRef,
}: {
  kind: Exclude<PlayerKind, null>;
  src: string;
  label: string;
  playerRef: RefObject<HTMLMediaElement | null>;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Notice tone="warning" title="Media could not be played">
        The browser could not load or decode this file. Timestamps stay available as text.
      </Notice>
    );
  }
  const common = {
    controls: true,
    preload: "metadata" as const,
    src,
    "aria-label": label,
    onError: () => setFailed(true),
  };
  return (
    <div className="player">
      {kind === "video" ? (
        <video {...common} ref={playerRef as RefObject<HTMLVideoElement | null>} />
      ) : (
        <audio {...common} ref={playerRef as RefObject<HTMLAudioElement | null>} />
      )}
    </div>
  );
}
