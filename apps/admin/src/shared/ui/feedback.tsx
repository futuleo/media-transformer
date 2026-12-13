import type { ReactNode } from "react";

export function Notice({
  tone,
  title,
  children,
  actionLabel,
  onAction,
  onDismiss,
}: {
  tone: "error" | "warning" | "info" | "success";
  title?: string;
  children: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}) {
  const glyph = { error: "✕", warning: "!", info: "i", success: "✓" }[tone];
  const urgent = tone === "error" || tone === "warning";
  return (
    <div className={`notice notice--${tone}`} role={urgent ? "alert" : "status"}>
      <span className="notice__glyph" aria-hidden="true">
        {glyph}
      </span>
      <div className="notice__body">
        {title ? <strong>{title}</strong> : null}
        <span>{children}</span>
      </div>
      {onAction && actionLabel ? (
        <button type="button" className="button button--secondary button--small" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
      {onDismiss ? (
        <button
          type="button"
          className="icon-button icon-button--small"
          aria-label="Dismiss message"
          onClick={onDismiss}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
    </div>
  );
}

export function LoadingState({ label }: { label: string }) {
  return (
    <div className="loading-state" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}% complete`}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Visually hidden live region for announcing background changes such as job completion. */
export function LiveRegion({ message }: { message: string }) {
  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  );
}
