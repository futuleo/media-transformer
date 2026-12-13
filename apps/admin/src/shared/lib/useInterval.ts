import { useEffect, useRef } from "react";

/** Runs `callback` every `delayMs` while `delayMs` is a number; pauses while the tab is hidden. */
export function useInterval(callback: () => void, delayMs: number | null): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });
  useEffect(() => {
    if (delayMs === null) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") saved.current();
    }, delayMs);
    return () => window.clearInterval(timer);
  }, [delayMs]);
}
