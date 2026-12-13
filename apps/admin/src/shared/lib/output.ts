export interface OutputSection {
  title: string;
  content: string;
  evidence_ids: string[];
}

export function parseOutputSections(value: unknown): OutputSection[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const parsed: OutputSection[] = [];
  for (const section of sections) {
    if (!section || typeof section !== "object" || Array.isArray(section)) return [];
    const record = section as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.content !== "string") return [];
    if (record.evidence_ids !== undefined &&
      (!Array.isArray(record.evidence_ids) ||
        record.evidence_ids.some((id) => typeof id !== "string"))) return [];
    parsed.push({
      title: record.title,
      content: record.content,
      evidence_ids: record.evidence_ids === undefined
        ? []
        : record.evidence_ids as string[],
    });
  }
  return parsed;
}
