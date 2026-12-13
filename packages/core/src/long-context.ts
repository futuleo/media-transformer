import type { Evidence, SectionSummary } from "./types.js";
import { evidenceCatalogFor } from "./prompts.js";

/**
 * Long-media context policy. See docs/architecture/rag-and-long-context.md for
 * the sizing analysis behind these defaults.
 */
export interface LongContextPolicy {
  /** Provider context window in tokens (MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS). */
  contextTokens: number;
  /** Tokens reserved for the provider response (MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS). */
  outputTokens: number;
  /** Duration at or above which hierarchical mode activates (MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS). */
  longMediaSeconds: number;
}

export const DEFAULT_LONG_CONTEXT_POLICY: Readonly<LongContextPolicy> = Object.freeze({
  contextTokens: 8192,
  outputTokens: 2048,
  longMediaSeconds: 7200,
});

/** Conservative estimate for transcript catalog lines with IDs, numbers, and timestamps. */
export const CHARS_PER_TOKEN_ESTIMATE = 3;
/** Share of the prompt evidence budget given to the hierarchical overview. */
export const OVERVIEW_BUDGET_SHARE = 0.25;
/** Upper bound for a stored or prompted overview. */
export const MAX_OVERVIEW_CHARS = 8000;
/** Smallest evidence budget that still leaves room for meaningful grounded output. */
export const MIN_EVIDENCE_BUDGET_TOKENS = 512;
/** Timeline windows guaranteed one evidence item in bounded non-RAG selection. */
export const EVIDENCE_COVERAGE_WINDOWS = 16;
export const OVERVIEW_PROMPT_HEADER =
  "\n\nLong-media overview context (bounded; use RAG evidence for claims):\n";

export class LongContextConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LongContextConfigError";
  }
}

function readPositiveInteger(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new LongContextConfigError(`${name} must be a positive integer`);
  }
  return value;
}

export function resolveLongContextPolicy(
  env: Record<string, string | undefined> = process.env,
): LongContextPolicy {
  const policy: LongContextPolicy = {
    contextTokens: readPositiveInteger(
      env,
      "MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS",
      DEFAULT_LONG_CONTEXT_POLICY.contextTokens,
    ),
    outputTokens: readPositiveInteger(
      env,
      "MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS",
      DEFAULT_LONG_CONTEXT_POLICY.outputTokens,
    ),
    longMediaSeconds: readPositiveInteger(
      env,
      "MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS",
      DEFAULT_LONG_CONTEXT_POLICY.longMediaSeconds,
    ),
  };
  if (policy.outputTokens >= policy.contextTokens) {
    throw new LongContextConfigError(
      "MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS must be smaller than MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS",
    );
  }
  return policy;
}

export function estimateTokens(text: string | number): number {
  const length = typeof text === "number" ? text : text.length;
  return Math.ceil(length / CHARS_PER_TOKEN_ESTIMATE);
}

export type LongContextMode = "full-catalog" | "hierarchical";
export type LongContextReason = "prompt-budget" | "duration";

export interface LongContextInput {
  durationSeconds: number;
  transcriptChars: number;
  evidenceCount: number;
  /** Characters of the full evidence catalog, joined by newlines. */
  catalogChars: number;
  /** Characters of the rendered prompt with an empty evidence catalog. */
  templateChars: number;
}

export interface LongContextDecision {
  mode: LongContextMode;
  reasons: LongContextReason[];
  durationSeconds: number;
  transcriptChars: number;
  evidenceCount: number;
  catalogTokens: number;
  evidenceBudgetTokens: number;
  /** Maximum evidence catalog characters sent to the provider. */
  evidenceBudgetChars: number;
  /** Maximum overview characters sent to the provider; 0 in full-catalog mode. */
  overviewBudgetChars: number;
  policy: LongContextPolicy;
}

/**
 * Dual-threshold decision. Hierarchical mode activates when the full evidence
 * catalog does not fit the provider prompt budget, or when media duration reaches
 * the long-media threshold. Otherwise the full catalog is sent and no summaries
 * are created.
 */
export function planLongContext(
  input: LongContextInput,
  policy: LongContextPolicy = DEFAULT_LONG_CONTEXT_POLICY,
): LongContextDecision {
  const evidenceBudgetTokens =
    policy.contextTokens - policy.outputTokens - estimateTokens(input.templateChars);
  if (evidenceBudgetTokens < MIN_EVIDENCE_BUDGET_TOKENS) {
    throw new LongContextConfigError(
      `Provider context leaves ${evidenceBudgetTokens} evidence tokens; at least ${MIN_EVIDENCE_BUDGET_TOKENS} are required. Increase MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS or lower MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS.`,
    );
  }
  const budgetChars = evidenceBudgetTokens * CHARS_PER_TOKEN_ESTIMATE;
  const catalogTokens = estimateTokens(input.catalogChars);
  const reasons: LongContextReason[] = [];
  if (catalogTokens > evidenceBudgetTokens) reasons.push("prompt-budget");
  if (input.durationSeconds >= policy.longMediaSeconds) reasons.push("duration");
  const hierarchical = reasons.length > 0;
  const overviewBudgetChars = hierarchical
    ? Math.min(MAX_OVERVIEW_CHARS, Math.floor(budgetChars * OVERVIEW_BUDGET_SHARE))
    : 0;
  return {
    mode: hierarchical ? "hierarchical" : "full-catalog",
    reasons,
    durationSeconds: input.durationSeconds,
    transcriptChars: input.transcriptChars,
    evidenceCount: input.evidenceCount,
    catalogTokens,
    evidenceBudgetTokens,
    evidenceBudgetChars: hierarchical
      ? budgetChars - overviewBudgetChars - OVERVIEW_PROMPT_HEADER.length
      : budgetChars,
    overviewBudgetChars,
    policy,
  };
}

function catalogLineCosts(evidence: Evidence[]): number[] {
  return evidenceCatalogFor(evidence).map((line) => line.length + 1);
}

/** Keeps evidence in the given (ranked) order while it fits the catalog budget. */
export function fitEvidenceToBudget(evidence: Evidence[], maxCatalogChars: number): Evidence[] {
  const costs = catalogLineCosts(evidence);
  const kept: Evidence[] = [];
  let used = 0;
  for (const [index, item] of evidence.entries()) {
    if (kept.length > 0 && used + costs[index] > maxCatalogChars) continue;
    kept.push(item);
    used += costs[index];
  }
  return kept;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "about",
  "what",
  "which",
  "create",
  "make",
  "summarize",
  "summary",
]);

function queryTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length >= 3 && !STOP_WORDS.has(term)),
    ),
  ];
}

function relevance(text: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    let occurrences = 0;
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) {
      occurrences += 1;
    }
    if (occurrences > 0) score += 10 + occurrences;
  }
  return score;
}

/**
 * Bounded evidence selection for hierarchical non-RAG jobs. Evidence must be in
 * chronological order. One relevant item per timeline window is selected first,
 * then the remaining budget is filled by goal relevance. Original evidence IDs
 * and ranges are preserved and the result stays chronological.
 */
export function selectBoundedEvidence(
  evidence: Evidence[],
  query: string,
  maxCatalogChars: number,
  coverageWindows = EVIDENCE_COVERAGE_WINDOWS,
): Evidence[] {
  const costs = catalogLineCosts(evidence);
  if (costs.reduce((sum, cost) => sum + cost, 0) <= maxCatalogChars) return evidence;
  const terms = queryTerms(query);
  const scores = evidence.map((item) => relevance(item.excerpt, terms));
  const chosen = new Set<number>();
  let used = 0;
  const tryAdd = (index: number): void => {
    if (chosen.has(index)) return;
    if (chosen.size > 0 && used + costs[index] > maxCatalogChars) return;
    chosen.add(index);
    used += costs[index];
  };
  const windows = Math.max(1, Math.min(coverageWindows, evidence.length));
  for (let window = 0; window < windows; window += 1) {
    const start = Math.floor((window * evidence.length) / windows);
    const end = Math.floor(((window + 1) * evidence.length) / windows);
    let best = start;
    for (let index = start + 1; index < end; index += 1) {
      if (scores[index] > scores[best]) best = index;
    }
    tryAdd(best);
  }
  const byRelevance = evidence
    .map((_, index) => index)
    .filter((index) => scores[index] > 0)
    .sort((a, b) => scores[b] - scores[a] || a - b);
  for (const index of byRelevance) tryAdd(index);
  return [...chosen].sort((a, b) => a - b).map((index) => evidence[index]);
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return text.slice(0, Math.max(0, maxChars));
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function rangeLabel(first: SectionSummary, last: SectionSummary): string {
  if (first.startSeconds !== undefined && last.endSeconds !== undefined) {
    return `[${first.startSeconds.toFixed(1)}-${last.endSeconds.toFixed(1)}s] `;
  }
  return `[chunks ${first.chunkStartIndex}-${last.chunkEndIndex}] `;
}

function sampleSections(group: SectionSummary[], budget: number): string {
  if (budget <= 0) return "";
  const count = Math.max(1, Math.min(group.length, Math.floor(budget / 60)));
  const share = Math.floor((budget - (count - 1)) / count);
  const picked = Array.from(
    { length: count },
    (_, index) => group[Math.floor((index * group.length) / count)],
  );
  return picked
    .map((section) => truncate(section.summary.replace(/\s+/g, " ").trim(), share))
    .join(" ");
}

/**
 * Builds a bounded, timeline-covering overview from section summaries. When all
 * sections fit, each section becomes one time-labelled line. Otherwise contiguous
 * sections are merged into evenly sized windows so the overview always spans the
 * whole media, never only its opening.
 */
export function createOverviewContext(
  sectionSummaries: SectionSummary[],
  maxChars = MAX_OVERVIEW_CHARS,
): string {
  if (sectionSummaries.length === 0 || maxChars <= 0) return "";
  const lines = sectionSummaries.map(
    (section) => `${rangeLabel(section, section)}${section.summary.replace(/\s+/g, " ").trim()}`,
  );
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  const minWindowChars = 160;
  const windows = Math.max(
    1,
    Math.min(sectionSummaries.length, Math.floor((maxChars + 1) / (minWindowChars + 1))),
  );
  const perWindow = Math.floor((maxChars - (windows - 1)) / windows);
  const output: string[] = [];
  for (let window = 0; window < windows; window += 1) {
    const start = Math.floor((window * sectionSummaries.length) / windows);
    const end = Math.floor(((window + 1) * sectionSummaries.length) / windows);
    const group = sectionSummaries.slice(start, end);
    const label = rangeLabel(group[0], group[group.length - 1]);
    output.push(truncate(`${label}${sampleSections(group, perWindow - label.length)}`, perWindow));
  }
  return output.join("\n").slice(0, maxChars);
}
