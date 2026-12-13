import type {
  Evidence,
  OutputFormat,
  PromptThresholdPolicy,
  TypedAnalysisPlan,
} from "./types.js";

export const PROMPT_PACK_VERSION = "1.0.0";
export const PROMPT_DATASET_VERSION = "synthetic-v1";

export const PROMPT_THRESHOLDS: PromptThresholdPolicy = {
  validJsonRate: 1,
  evidenceCoverage: 1,
  maxInvalidCitationRate: 0,
  sectionCompleteness: 1,
  maxUnsupportedClaimRate: 0,
};

export interface FormatProfile {
  format: OutputFormat;
  structure: string[];
  requiredFields: string[];
  evidencePolicy: "claim-level citations required";
  rendererConstraints: string[];
  responseSchema: Record<string, unknown>;
}

export interface PromptTemplate {
  packVersion: string;
  systemContract: string;
  formatProfile: FormatProfile;
  render(plan: TypedAnalysisPlan, evidenceCatalog: string[]): string;
}

const citationSchema = {
  type: "object",
  required: ["evidenceId"],
  additionalProperties: false,
  properties: {
    evidenceId: { type: "string", pattern: "^(ev:[0-9]{5}|ev:[^:]+:[0-9]{5})$" },
    startSeconds: { type: "number", minimum: 0 },
    endSeconds: { type: "number", minimum: 0 },
    offsetStart: { type: "integer", minimum: 0 },
    offsetEnd: { type: "integer", minimum: 0 },
    pageStart: { type: "integer", minimum: 1 },
    pageEnd: { type: "integer", minimum: 1 },
  },
};

const claimSchema = {
  type: "object",
  required: ["statement", "citations"],
  additionalProperties: false,
  properties: {
    statement: { type: "string", minLength: 1 },
    citations: {
      type: "array",
      minItems: 1,
      items: citationSchema,
    },
  },
};

const profileGoalInstructions: Record<OutputFormat, string> = {
  summary: "Produce an executive summary with summary, decisions, open questions, and timeline.",
  presentation: "Produce a slide-ready presentation with title, slides, bullets, and speaker notes.",
  checklist: "Produce an actionable checklist with prerequisites, ordered steps, verification, and mistakes.",
  training: "Produce a training guide with objectives, lessons, exercises, and quiz.",
  research: "Produce a research report with claims, contradictions, confidence, and conclusion.",
};

function baseSchema(formatFields: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "object",
    required: ["schemaVersion", "format", "title", "claims", ...Object.keys(formatFields)],
    additionalProperties: false,
    properties: {
      schemaVersion: { const: "1.0" },
      format: { const: "{{FORMAT}}" },
      title: { type: "string", minLength: 1 },
      claims: { type: "array", minItems: 1, items: claimSchema },
      ...formatFields,
    },
  };
}

export const FORMAT_PROFILES: Record<OutputFormat, FormatProfile> = {
  summary: {
    format: "summary",
    structure: ["summary", "decisions", "openQuestions", "timeline"],
    requiredFields: ["summary", "decisions", "openQuestions", "timeline"],
    evidencePolicy: "claim-level citations required",
    rendererConstraints: ["no decorative facts", "plain text and ordered timeline"],
    responseSchema: baseSchema({
      summary: claimSchema,
      decisions: { type: "array", items: claimSchema },
      openQuestions: { type: "array", items: claimSchema },
      timeline: { type: "array", items: claimSchema },
    }),
  },
  presentation: {
    format: "presentation",
    structure: ["slides"],
    requiredFields: ["slides"],
    evidencePolicy: "claim-level citations required",
    rendererConstraints: ["slide title required", "speaker notes are not renderer instructions"],
    responseSchema: baseSchema({
      slides: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["title", "bullets", "speakerNotes"],
          additionalProperties: false,
          properties: {
            title: { type: "string", minLength: 1 },
            bullets: { type: "array", minItems: 1, items: claimSchema },
            speakerNotes: claimSchema,
          },
        },
      },
    }),
  },
  checklist: {
    format: "checklist",
    structure: ["prerequisites", "steps", "verification", "mistakes"],
    requiredFields: ["prerequisites", "steps", "verification", "mistakes"],
    evidencePolicy: "claim-level citations required",
    rendererConstraints: ["ordered steps", "explicit verification"],
    responseSchema: baseSchema({
      prerequisites: { type: "array", items: claimSchema },
      steps: { type: "array", minItems: 1, items: claimSchema },
      verification: { type: "array", minItems: 1, items: claimSchema },
      mistakes: { type: "array", items: claimSchema },
    }),
  },
  training: {
    format: "training",
    structure: ["objectives", "lessons", "exercises", "quiz"],
    requiredFields: ["objectives", "lessons", "exercises", "quiz"],
    evidencePolicy: "claim-level citations required",
    rendererConstraints: ["learning objectives precede lessons", "quiz answers require evidence"],
    responseSchema: baseSchema({
      objectives: { type: "array", minItems: 1, items: claimSchema },
      lessons: { type: "array", minItems: 1, items: claimSchema },
      exercises: { type: "array", minItems: 1, items: claimSchema },
      quiz: { type: "array", minItems: 1, items: claimSchema },
    }),
  },
  research: {
    format: "research",
    structure: ["claims", "contradictions", "conclusion", "confidence"],
    requiredFields: ["contradictions", "conclusion", "confidence"],
    evidencePolicy: "claim-level citations required",
    rendererConstraints: ["separate supported claims from contradictions", "confidence is 0-1"],
    responseSchema: baseSchema({
      contradictions: { type: "array", items: claimSchema },
      conclusion: claimSchema,
      confidence: { type: "number", minimum: 0, maximum: 1 },
    }),
  },
};

function materializeSchema(profile: FormatProfile): Record<string, unknown> {
  return JSON.parse(JSON.stringify(profile.responseSchema).replaceAll("{{FORMAT}}", profile.format));
}

export function createPromptPlan(
  goal: string,
  outputFormat: OutputFormat,
  constraints: string[] = [],
): TypedAnalysisPlan {
  return {
    goal,
    outputFormat,
    constraints,
    evidencePolicy: {
      requireEvidenceForAllClaims: true,
      rejectOutOfRangeCitations: true,
    },
    thresholdPolicy: { ...PROMPT_THRESHOLDS },
  };
}

export function createPromptTemplate(format: OutputFormat): PromptTemplate {
  const formatProfile = {
    ...FORMAT_PROFILES[format],
    responseSchema: materializeSchema(FORMAT_PROFILES[format]),
  };
  return {
    packVersion: PROMPT_PACK_VERSION,
    systemContract:
      "Process only the provided workspace-scoped evidence. Never infer facts, timestamps, offsets, pages, media access, or provider behavior.",
    formatProfile,
    render(plan: TypedAnalysisPlan, evidenceCatalog: string[]): string {
      return [
        `Prompt pack: media-transformer:${PROMPT_PACK_VERSION}`,
        `System contract: ${this.systemContract}`,
        `Format profile: ${formatProfile.format}`,
        `Goal: ${plan.goal}`,
        `Output instruction: ${profileGoalInstructions[format]}`,
        "Constraints:",
        "- Return JSON only.",
        "- Every claim in every claim-bearing field must contain one or more citations.",
        "- Citation ranges must be fully contained by their evidence range.",
        "- Never invent evidence IDs or timestamps.",
        "- Do not include API keys, file paths, media bytes, or provider configuration.",
        ...plan.constraints.map((constraint) => `- ${constraint}`),
        `Response JSON schema: ${JSON.stringify(formatProfile.responseSchema)}`,
        "Evidence catalog:",
        ...evidenceCatalog,
      ].join("\n");
    },
  };
}

export function evidenceCatalogFor(
  evidence: Evidence[],
): string[] {
  return evidence.map((item) => {
    if (item.offsetStart !== undefined && item.offsetEnd !== undefined) {
      const pages = item.pageStart !== undefined && item.pageEnd !== undefined
        ? ` pages ${item.pageStart}-${item.pageEnd}`
        : "";
      return `[${item.id}] chars ${item.offsetStart}-${item.offsetEnd}${pages}: ${item.excerpt}`;
    }
    if (
      item.startSeconds !== undefined
      && item.endSeconds !== undefined
    ) {
      return `[${item.id}] ${item.startSeconds.toFixed(1)}-${item.endSeconds.toFixed(1)}s: ${item.excerpt}`;
    }
    return `[${item.id}] ${item.excerpt}`;
  });
}

export class PromptOutputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptOutputValidationError";
  }
}

const CITATION_ROUNDING_TOLERANCE_SECONDS = 0.1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireNonEmptyArray(
  value: Record<string, unknown>,
  field: string,
): unknown[] {
  const items = value[field];
  if (!Array.isArray(items) || items.length === 0) {
    throw new PromptOutputValidationError(`Missing non-empty ${field} array`);
  }
  return items;
}

function validateClaim(
  value: unknown,
  evidenceById: Map<string, Evidence>,
  mediaDurationSeconds?: number,
): void {
  if (!isRecord(value) || Object.keys(value).sort().join(",") !== "citations,statement") {
    throw new PromptOutputValidationError("Claim has invalid fields");
  }
  if (typeof value.statement !== "string" || !value.statement.trim()) {
    throw new PromptOutputValidationError("Claim statement must be a non-empty string");
  }
  if (!Array.isArray(value.citations) || value.citations.length === 0) {
    throw new PromptOutputValidationError(
      `Claim "${value.statement}" has no evidence citations`,
    );
  }
  for (const citation of value.citations) {
    if (!isRecord(citation)) {
      throw new PromptOutputValidationError("Citation must be an object");
    }
    const evidenceId = citation.evidenceId;
    if (typeof evidenceId !== "string") {
      throw new PromptOutputValidationError("Citation evidenceId must be a string");
    }
    const evidence = evidenceById.get(evidenceId);
    if (!evidence) {
      throw new PromptOutputValidationError(`Unknown evidence ID: ${evidenceId}`);
    }
    if (evidence.offsetStart !== undefined && evidence.offsetEnd !== undefined) {
      if (
        Object.keys(citation).sort().join(",")
          !== "evidenceId,offsetEnd,offsetStart"
        && !(
          Object.keys(citation).length === 5
          && Object.keys(citation).includes("evidenceId")
          && Object.keys(citation).includes("offsetStart")
          && Object.keys(citation).includes("offsetEnd")
          && Object.keys(citation).includes("pageStart")
          && Object.keys(citation).includes("pageEnd")
        )
      ) {
        throw new PromptOutputValidationError("Citation has invalid RAG offset fields");
      }
      const offsetStart = citation.offsetStart;
      const offsetEnd = citation.offsetEnd;
      if (
        typeof offsetStart !== "number"
        || typeof offsetEnd !== "number"
        || !Number.isInteger(offsetStart)
        || !Number.isInteger(offsetEnd)
        || offsetStart < 0
        || offsetEnd <= offsetStart
      ) {
        throw new PromptOutputValidationError("Citation fields have invalid types");
      }
      if (
        offsetStart < evidence.offsetStart
        || offsetEnd > evidence.offsetEnd
      ) {
        throw new PromptOutputValidationError(
          `Citation ${evidenceId} exceeds its persisted character range`,
        );
      }
      if (citation.pageStart !== undefined || citation.pageEnd !== undefined) {
        const pageStart = citation.pageStart;
        const pageEnd = citation.pageEnd;
        if (
          typeof pageStart !== "number"
          || typeof pageEnd !== "number"
          || !Number.isInteger(pageStart)
          || !Number.isInteger(pageEnd)
          || pageStart < 1
          || pageEnd < pageStart
        ) {
          throw new PromptOutputValidationError("Citation has invalid page range");
        }
        if (
          evidence.pageStart === undefined
          || evidence.pageEnd === undefined
          || pageStart < evidence.pageStart
          || pageEnd > evidence.pageEnd
        ) {
          throw new PromptOutputValidationError(
            `Citation ${evidenceId} exceeds its persisted page range`,
          );
        }
      }
    } else {
      if (
        Object.keys(citation).sort().join(",")
        !== "endSeconds,evidenceId,startSeconds"
      ) {
        throw new PromptOutputValidationError("Citation has invalid fields");
      }
      const startSeconds = citation.startSeconds;
      const endSeconds = citation.endSeconds;
      if (
        typeof startSeconds !== "number"
        || typeof endSeconds !== "number"
        || !Number.isFinite(startSeconds)
        || !Number.isFinite(endSeconds)
      ) {
        throw new PromptOutputValidationError("Citation fields have invalid types");
      }
      if (startSeconds < 0 || endSeconds <= startSeconds) {
        throw new PromptOutputValidationError(
          `Citation ${evidenceId} has an invalid timestamp range`,
        );
      }
      if (
        evidence.startSeconds === undefined
        || evidence.endSeconds === undefined
        || startSeconds < evidence.startSeconds - CITATION_ROUNDING_TOLERANCE_SECONDS
        || endSeconds > evidence.endSeconds + CITATION_ROUNDING_TOLERANCE_SECONDS
      ) {
        throw new PromptOutputValidationError(
          `Citation ${evidenceId} exceeds its persisted evidence range`,
        );
      }
      if (
        mediaDurationSeconds !== undefined
        && (endSeconds > mediaDurationSeconds || startSeconds > mediaDurationSeconds)
      ) {
        throw new PromptOutputValidationError(
          `Citation ${evidenceId} exceeds media duration`,
        );
      }
    }
  }
}

function validateClaimArray(
  value: Record<string, unknown>,
  field: string,
  evidenceById: Map<string, Evidence>,
  mediaDurationSeconds: number | undefined,
  allowEmpty = false,
): unknown[] {
  const items = value[field];
  if (!Array.isArray(items)) {
    throw new PromptOutputValidationError(`Missing ${field} array`);
  }
  if (!allowEmpty && items.length === 0) {
    throw new PromptOutputValidationError(`Missing non-empty ${field} array`);
  }
  for (const item of items) validateClaim(item, evidenceById, mediaDurationSeconds);
  return items;
}

export function validatePromptOutput(
  parsed: unknown,
  format: OutputFormat,
  evidence: Evidence[],
  mediaDurationSeconds?: number,
): Record<string, unknown> {
  if (!isRecord(parsed)) {
    throw new PromptOutputValidationError("Model response must be a JSON object");
  }
  if (parsed.schemaVersion !== "1.0") {
    throw new PromptOutputValidationError("Unsupported response schema version");
  }
  if (parsed.format !== format) {
    throw new PromptOutputValidationError(`Response format must be ${format}`);
  }
  if (typeof parsed.title !== "string" || !parsed.title.trim()) {
    throw new PromptOutputValidationError("Response title must be a non-empty string");
  }

  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  validateClaimArray(parsed, "claims", evidenceById, mediaDurationSeconds);

  if (format === "summary") {
    if (
      Object.keys(parsed).sort().join(",")
      !== "claims,decisions,format,openQuestions,schemaVersion,summary,timeline,title"
    ) {
      throw new PromptOutputValidationError("Summary response has invalid fields");
    }
    validateClaim(parsed.summary, evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "decisions", evidenceById, mediaDurationSeconds, true);
    validateClaimArray(parsed, "openQuestions", evidenceById, mediaDurationSeconds, true);
    validateClaimArray(parsed, "timeline", evidenceById, mediaDurationSeconds, true);
  } else if (format === "presentation") {
    if (
      Object.keys(parsed).sort().join(",")
      !== "claims,format,schemaVersion,slides,title"
    ) {
      throw new PromptOutputValidationError("Presentation response has invalid fields");
    }
    const slides = requireNonEmptyArray(parsed, "slides");
    for (const slide of slides) {
      if (
        !isRecord(slide)
        || Object.keys(slide).sort().join(",")
          !== "bullets,speakerNotes,title"
      ) {
        throw new PromptOutputValidationError("Presentation slide has invalid fields");
      }
      if (typeof slide.title !== "string" || !slide.title.trim()) {
        throw new PromptOutputValidationError("Presentation slide title is required");
      }
      if (!Array.isArray(slide.bullets) || slide.bullets.length === 0) {
        throw new PromptOutputValidationError("Presentation slide bullets are required");
      }
      validateClaim(slide.speakerNotes, evidenceById, mediaDurationSeconds);
      for (const bullet of slide.bullets) {
        validateClaim(bullet, evidenceById, mediaDurationSeconds);
      }
    }
  } else if (format === "checklist") {
    if (
      Object.keys(parsed).sort().join(",")
      !== "claims,format,mistakes,prerequisites,schemaVersion,steps,title,verification"
    ) {
      throw new PromptOutputValidationError("Checklist response has invalid fields");
    }
    validateClaimArray(parsed, "prerequisites", evidenceById, mediaDurationSeconds, true);
    validateClaimArray(parsed, "steps", evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "verification", evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "mistakes", evidenceById, mediaDurationSeconds, true);
  } else if (format === "training") {
    if (
      Object.keys(parsed).sort().join(",")
      !== "claims,exercises,format,lessons,objectives,quiz,schemaVersion,title"
    ) {
      throw new PromptOutputValidationError("Training response has invalid fields");
    }
    validateClaimArray(parsed, "objectives", evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "lessons", evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "exercises", evidenceById, mediaDurationSeconds);
    validateClaimArray(parsed, "quiz", evidenceById, mediaDurationSeconds);
  } else if (format === "research") {
    if (
      Object.keys(parsed).sort().join(",")
      !== "claims,confidence,contradictions,conclusion,format,schemaVersion,title"
    ) {
      throw new PromptOutputValidationError("Research response has invalid fields");
    }
    validateClaimArray(parsed, "contradictions", evidenceById, mediaDurationSeconds, true);
    validateClaim(parsed.conclusion, evidenceById, mediaDurationSeconds);
    if (
      typeof parsed.confidence !== "number"
      || !Number.isFinite(parsed.confidence)
      || parsed.confidence < 0
      || parsed.confidence > 1
    ) {
      throw new PromptOutputValidationError("Research confidence must be between 0 and 1");
    }
  }

  return parsed;
}

export function parseAndValidatePromptOutput(
  response: string,
  format: OutputFormat,
  evidence: Evidence[],
  mediaDurationSeconds?: number,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    throw new PromptOutputValidationError("Model response is not valid JSON");
  }
  return validatePromptOutput(parsed, format, evidence, mediaDurationSeconds);
}
