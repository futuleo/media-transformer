import type { ReactNode } from "react";

export type StatusTone = "neutral" | "progress" | "success" | "danger" | "warning";

const GLYPHS: Record<StatusTone, string> = {
  neutral: "○",
  progress: "◔",
  success: "✓",
  danger: "✕",
  warning: "!",
};

/** Status chip that always pairs text with a glyph so meaning never depends on color alone. */
export function StatusBadge({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={`badge badge--${tone}`}>
      <span aria-hidden="true">{GLYPHS[tone]}</span>
      {children}
    </span>
  );
}
