import type { Source } from "../../../shared/types/contracts";
import { StatusBadge, type StatusTone } from "../../../shared/ui/StatusBadge";
import { SOURCE_STATUS_LABEL } from "../model/source";

const TONES: Record<Source["status"], StatusTone> = {
  ready: "success",
  processing: "progress",
  failed: "danger",
};

export function SourceStatusBadge({ status }: { status: Source["status"] }) {
  return <StatusBadge tone={TONES[status]}>{SOURCE_STATUS_LABEL[status]}</StatusBadge>;
}
