import type { OutputFormat, Provider, Source } from "../../../shared/types/contracts";
import { findProvider } from "../../../entities/provider/model/provider";

export interface JobDraft {
  sourceId: string;
  goal: string;
  format: OutputFormat;
  provider: string;
  externalTrafficAcknowledged: boolean;
}

export function canStartJob(draft: JobDraft, sources: Source[], providers: Provider[]): boolean {
  const source = sources.find((item) => item.id === draft.sourceId);
  const provider = findProvider(providers, draft.provider);
  if (!source?.mediaId || !provider || !draft.goal.trim()) return false;
  return !provider.external || draft.externalTrafficAcknowledged;
}

/** Builds the create-job request; external acknowledgement is only sent for external providers. */
export function toJobRequest(draft: JobDraft, source: Source, provider: Provider) {
  return {
    mediaId: source.mediaId as string,
    workspaceId: source.workspaceId,
    sourceId: source.id,
    sourceIds: [source.id],
    goal: draft.goal.trim(),
    outputFormat: draft.format,
    provider: provider.name,
    externalTrafficAcknowledged: provider.external ? draft.externalTrafficAcknowledged : undefined,
  };
}

export type WizardStep = 1 | 2 | 3;

export const WIZARD_STEPS: Array<{ step: WizardStep; label: string }> = [
  { step: 1, label: "Source" },
  { step: 2, label: "Goal and format" },
  { step: 3, label: "Provider and review" },
];

/** A step may be left only when the inputs it owns are valid. */
export function canLeaveStep(
  step: WizardStep,
  draft: JobDraft,
  sources: Source[],
  providers: Provider[],
): boolean {
  if (step === 1)
    return sources.some((item) => item.id === draft.sourceId && Boolean(item.mediaId));
  if (step === 2) return Boolean(draft.goal.trim());
  return canStartJob(draft, sources, providers);
}
