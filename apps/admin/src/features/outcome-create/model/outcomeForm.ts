import type { OutputFormat, Provider, Source } from "../../../shared/types/contracts";
import { isProcessable } from "../../../entities/source/model/source";
import { findProvider } from "../../../entities/provider/model/provider";

export interface JobDraft {
  sourceIds: string[];
  goal: string;
  format: OutputFormat;
  provider: string;
  externalTrafficAcknowledged: boolean;
}

/** Selected sources that still exist and can be processed, in library order. */
export function selectedSources(draft: JobDraft, sources: Source[]): Source[] {
  return sources.filter((item) => draft.sourceIds.includes(item.id) && isProcessable(item));
}

/** Every selected id must resolve to a processable media source; there must be at least one. */
export function hasValidSelection(draft: JobDraft, sources: Source[]): boolean {
  const ids = new Set(draft.sourceIds);
  return ids.size > 0 && selectedSources(draft, sources).length === ids.size;
}

export function canStartJob(draft: JobDraft, sources: Source[], providers: Provider[]): boolean {
  const provider = findProvider(providers, draft.provider);
  if (!hasValidSelection(draft, sources) || !provider || !draft.goal.trim()) return false;
  return !provider.external || draft.externalTrafficAcknowledged;
}

/** Builds the create-job request carrying every selected source; the acknowledgement is only sent for external providers. */
export function toJobRequest(draft: JobDraft, sources: Source[], provider: Provider) {
  const chosen = selectedSources(draft, sources);
  return {
    workspaceId: chosen[0]?.workspaceId,
    sourceIds: chosen.map((item) => item.id),
    goal: draft.goal.trim(),
    outputFormat: draft.format,
    provider: provider.name,
    externalTrafficAcknowledged: provider.external ? draft.externalTrafficAcknowledged : undefined,
  };
}

export type WizardStep = 1 | 2 | 3;

export const WIZARD_STEPS: Array<{ step: WizardStep; label: string }> = [
  { step: 1, label: "Sources" },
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
  if (step === 1) return hasValidSelection(draft, sources);
  if (step === 2) return Boolean(draft.goal.trim());
  return canStartJob(draft, sources, providers);
}
