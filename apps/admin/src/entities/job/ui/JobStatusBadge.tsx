import type { JobStatus } from "../../../shared/types/contracts";
import { StatusBadge, type StatusTone } from "../../../shared/ui/StatusBadge";
import { STATUS_LABEL } from "../model/job";

const TONES: Record<JobStatus, StatusTone> = {
  queued: "neutral",
  running: "progress",
  completed: "success",
  failed: "danger",
  cancelled: "warning",
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return <StatusBadge tone={TONES[status]}>{STATUS_LABEL[status]}</StatusBadge>;
}
