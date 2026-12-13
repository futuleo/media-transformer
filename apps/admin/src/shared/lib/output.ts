export interface OutputSection {
  title: string;
  content: string;
  evidence_ids: string[];
}

export function parseOutputSections(
  value: unknown,
  knownEvidenceIds: ReadonlySet<string>,
): OutputSection[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const parsed: OutputSection[] = [];
  for (const section of sections) {
    if (!section || typeof section !== "object" || Array.isArray(section)) return [];
    const record = section as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.content !== "string") return [];
    if (
      !Array.isArray(record.evidence_ids) ||
      record.evidence_ids.length === 0 ||
      record.evidence_ids.some((id) => typeof id !== "string" || !knownEvidenceIds.has(id))
    )
      return [];
    parsed.push({
      title: record.title,
      content: record.content,
      evidence_ids: record.evidence_ids as string[],
    });
  }
  return parsed;
}

export interface LooseSection {
  title: string;
  content: string;
  evidence_ids: string[];
  /** Evidence ids that are not part of the job's evidence set. */
  missing_evidence_ids: string[];
}

export type OutputView =
  | { kind: "verified"; sections: OutputSection[] }
  | { kind: "unverified"; sections: LooseSection[]; unverifiedCount: number }
  | { kind: "raw"; text: string };

/** Pretty-prints any value so an unrecognised artifact is still readable. */
export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function parseLooseSections(value: unknown, known: ReadonlySet<string>): LooseSection[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const parsed: LooseSection[] = [];
  for (const section of sections) {
    if (!section || typeof section !== "object" || Array.isArray(section)) return [];
    const record = section as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.content !== "string") return [];
    const ids = Array.isArray(record.evidence_ids)
      ? record.evidence_ids.filter((id): id is string => typeof id === "string")
      : [];
    parsed.push({
      title: record.title,
      content: record.content,
      evidence_ids: ids.filter((id) => known.has(id)),
      missing_evidence_ids: ids.filter((id) => !known.has(id)),
    });
  }
  return parsed;
}

/**
 * Chooses how to show a generated artifact. Strictly evidenced sections are preferred, but an
 * artifact is never hidden: missing evidence downgrades verification and anything unrecognised
 * falls back to its raw JSON.
 */
export function describeOutput(value: unknown, known: ReadonlySet<string>): OutputView | null {
  if (value === null || value === undefined) return null;
  const strict = parseOutputSections(value, known);
  if (strict.length > 0) return { kind: "verified", sections: strict };
  const loose = parseLooseSections(value, known);
  if (loose.length > 0) {
    const unverifiedCount = loose.filter(
      (section) => section.evidence_ids.length === 0 || section.missing_evidence_ids.length > 0,
    ).length;
    return { kind: "unverified", sections: loose, unverifiedCount };
  }
  return { kind: "raw", text: prettyJson(value) };
}

export interface OutputDownload {
  filename: string;
  mimeType: string;
  content: string;
  label: string;
}

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "outcome";
}

function toMarkdown(title: string, sections: LooseSection[]): string {
  const body = sections.map((section) => {
    const ids = [...section.evidence_ids, ...section.missing_evidence_ids];
    const unverified = section.evidence_ids.length === 0 || section.missing_evidence_ids.length > 0;
    const notes = [
      ids.length > 0 ? `Evidence: ${ids.join(", ")}` : null,
      unverified ? "Evidence not fully verified." : null,
    ].filter(Boolean);
    const footer = notes.length > 0 ? `\n\n_${notes.join(" ")}_` : "";
    return `## ${section.title}\n\n${section.content}${footer}`;
  });
  return `# ${title}\n\n${body.join("\n\n")}\n`;
}

/** JSON is always offered; Markdown only when the artifact has readable sections. */
export function outputDownloads(
  jobId: string,
  title: string,
  value: unknown,
  known: ReadonlySet<string>,
): OutputDownload[] {
  if (value === null || value === undefined) return [];
  const base = `outcome-${slug(jobId)}`;
  const downloads: OutputDownload[] = [
    {
      filename: `${base}.json`,
      mimeType: "application/json",
      content: `${prettyJson(value)}\n`,
      label: "Download JSON",
    },
  ];
  const sections = parseLooseSections(value, known);
  if (sections.length > 0) {
    downloads.push({
      filename: `${base}.md`,
      mimeType: "text/markdown",
      content: toMarkdown(title, sections),
      label: "Download Markdown",
    });
  }
  return downloads;
}
