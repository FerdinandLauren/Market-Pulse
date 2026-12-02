/**
 * MarketPulse — shared data contracts.
 *
 * SINGLE SOURCE OF TRUTH for every shape that crosses a boundary:
 *   n8n (MP-02 webhook)  <->  Next.js server  <->  SQLite  <->  React UI
 *
 * Rules this file encodes:
 *  1. Every key is always present on the wire. "No value" is `null`, never a missing key.
 *  2. Anything arriving from n8n is UNTRUSTED. Only `parseMp02Body` may produce an
 *     `Mp02Success`; nothing else in the app may trust a raw payload.
 *  3. Epistemic labels (`factsVsInterpretation`) and the approval gate
 *     (`blockingIssues`, `approvalRecommendation`) are DERIVED by our server, never
 *     accepted from the model.
 *
 * NOTE: `import { z } from "zod"` lives here, so client components must use
 * `import type { ... }` for types. Only server code may import the schemas.
 */
import { z } from "zod";

/* ============================================================================
 * 0. Primitives and limits
 * ========================================================================== */

/** ISO-8601 UTC instant, e.g. "2026-12-02T08:00:00.000Z". Stored as TEXT in SQLite. */
export type IsoDateTime = string;

export const ISO_DATE_TIME_SCHEMA = z.string().refine(
  (value) => !Number.isNaN(Date.parse(value)),
  { message: "Expected an ISO-8601 datetime string" },
);

/** Absolute http(s) URL only. Rejects `javascript:`, `data:`, `mailto:` before they reach an href. */
export const HTTP_URL_SCHEMA = z.string().refine(
  (value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  },
  { message: "Expected an absolute http(s) URL" },
);

/**
 * Hard limits applied at the boundary so a runaway LLM cannot write 4 MB rows.
 * Instagram platform limits are marked (platform).
 */
export const LIMITS = {
  titleMax: 300,
  descriptionMax: 4000,
  publisherMax: 120,
  factsMax: 20,
  captionMax: 2200, // (platform) Instagram caption limit
  hookMax: 300,
  hashtagsMax: 30, // (platform) Instagram hashtag limit
  carouselMin: 5,
  carouselMax: 7,
  slideHeadingMax: 120,
  slideBodyMax: 400,
  newsItemsPerResponseMax: 50,
  sourcesPerRequestMax: 50,
} as const;

/* ============================================================================
 * 1. NewsCategory
 * ========================================================================== */

export const NEWS_CATEGORY_IDS = [
  "kpr-financing",
  "property-prices-affordability",
  "government-housing-policy",
  "residential-housing-trends",
] as const;

export type NewsCategory = (typeof NEWS_CATEGORY_IDS)[number];

export const NEWS_CATEGORY_LABELS: Record<NewsCategory, string> = {
  "kpr-financing": "KPR & Financing",
  "property-prices-affordability": "Property Prices & Affordability",
  "government-housing-policy": "Government Housing Policy",
  "residential-housing-trends": "Residential & Housing Trends",
};

export const NEWS_CATEGORIES: ReadonlyArray<{ id: NewsCategory; label: string }> =
  NEWS_CATEGORY_IDS.map((id) => ({ id, label: NEWS_CATEGORY_LABELS[id] }));

export function isNewsCategory(value: unknown): value is NewsCategory {
  return (
    typeof value === "string" &&
    (NEWS_CATEGORY_IDS as readonly string[]).includes(value)
  );
}

/* ============================================================================
 * 2. NewsItem
 * ========================================================================== */

export const NEWS_CREDIBILITY_LEVELS = [
  "official",
  "major-publisher",
  "aggregator-discovered",
] as const;
export type NewsCredibility = (typeof NEWS_CREDIBILITY_LEVELS)[number];

export const NEWS_CREDIBILITY_LABELS: Record<NewsCredibility, string> = {
  official: "Official source",
  "major-publisher": "Major publisher",
  "aggregator-discovered": "Aggregator-discovered",
};

export const ACCESSIBILITY_STATUSES = [
  "full",
  "metadata-only",
  "inaccessible",
] as const;
export type AccessibilityStatus = (typeof ACCESSIBILITY_STATUSES)[number];

export const ACCESSIBILITY_STATUS_LABELS: Record<AccessibilityStatus, string> = {
  full: "Full text",
  "metadata-only": "Metadata only",
  inaccessible: "Inaccessible",
};

export interface NewsItem {
  id: string;
  title: string;
  publisher: string;
  url: string;
  publishedAt: IsoDateTime | null;
  retrievedAt: IsoDateTime;
  description: string;
  category: NewsCategory;
  credibility: NewsCredibility;
  relevanceScore: number;
  accessibilityStatus: AccessibilityStatus;
  facts: string[];
  isRelevant: boolean;
  dedupeHash: string;
}

export const NewsItemSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().min(1).max(LIMITS.titleMax),
  publisher: z.string().min(1).max(LIMITS.publisherMax),
  url: HTTP_URL_SCHEMA,
  publishedAt: ISO_DATE_TIME_SCHEMA.nullable(),
  retrievedAt: ISO_DATE_TIME_SCHEMA,
  description: z.string().max(LIMITS.descriptionMax),
  category: z.enum(NEWS_CATEGORY_IDS),
  credibility: z.enum(NEWS_CREDIBILITY_LEVELS),
  relevanceScore: z.number().int().min(0).max(100),
  accessibilityStatus: z.enum(ACCESSIBILITY_STATUSES),
  facts: z.array(z.string().min(1).max(500)).max(LIMITS.factsMax),
  isRelevant: z.boolean(),
  dedupeHash: z.string().min(8).max(128),
});

/* ============================================================================
 * 3. MarketInsight — sections A–G + facts-vs-interpretation marker
 * ========================================================================== */

export const INSIGHT_FIELDS = [
  "mainDevelopment",
  "verifiedFacts",
  "audienceImplications",
  "practicalQuestions",
  "contentOpportunity",
  "recommendedAngle",
  "limitations",
] as const;
export type InsightField = (typeof INSIGHT_FIELDS)[number];

export type InsightEpistemic = "verified" | "mixed" | "interpretation";

export const INSIGHT_EPISTEMICS: Record<InsightField, InsightEpistemic> = {
  mainDevelopment: "mixed",
  verifiedFacts: "verified",
  audienceImplications: "interpretation",
  practicalQuestions: "interpretation",
  contentOpportunity: "interpretation",
  recommendedAngle: "interpretation",
  limitations: "interpretation",
};

export interface FactsVsInterpretation {
  verified: InsightField[];
  mixed: InsightField[];
  interpretation: InsightField[];
  note: string;
}

export function buildFactsVsInterpretation(): FactsVsInterpretation {
  const verified: InsightField[] = [];
  const mixed: InsightField[] = [];
  const interpretation: InsightField[] = [];

  for (const field of INSIGHT_FIELDS) {
    const bucket = INSIGHT_EPISTEMICS[field];
    if (bucket === "verified") verified.push(field);
    else if (bucket === "mixed") mixed.push(field);
    else interpretation.push(field);
  }

  return {
    verified,
    mixed,
    interpretation,
    note:
      "Only `verifiedFacts`, and the event itself described in `mainDevelopment`, are " +
      "traceable to the source article. Every other field is AI interpretation and must " +
      "never be presented to readers as established fact.",
  };
}

export interface InsightAnalysis {
  mainDevelopment: string;
  verifiedFacts: string[];
  audienceImplications: string[];
  practicalQuestions: string[];
  contentOpportunity: string;
  recommendedAngle: string;
  limitations: string[];
}

export interface MarketInsight extends InsightAnalysis {
  factsVsInterpretation: FactsVsInterpretation;
}

export const InsightAnalysisSchema = z.object({
  mainDevelopment: z.string().min(1).max(2000),
  verifiedFacts: z.array(z.string().min(1).max(600)).min(1).max(12),
  audienceImplications: z.array(z.string().min(1).max(600)).min(1).max(8),
  practicalQuestions: z.array(z.string().min(1).max(400)).min(1).max(8),
  contentOpportunity: z.string().min(1).max(1500),
  recommendedAngle: z.string().min(1).max(1000),
  limitations: z.array(z.string().min(1).max(600)).min(1).max(8),
});

export function toMarketInsight(analysis: InsightAnalysis): MarketInsight {
  return { ...analysis, factsVsInterpretation: buildFactsVsInterpretation() };
}

/* ============================================================================
 * 4. Generation inputs, content and validation
 * ========================================================================== */

export const CONTENT_OBJECTIVES = [
  "education",
  "awareness",
  "engagement",
  "myth-vs-fact",
  "practical-guidance",
  "market-insight",
] as const;
export type ContentObjective = (typeof CONTENT_OBJECTIVES)[number];

export const CONTENT_OBJECTIVE_LABELS: Record<ContentObjective, string> = {
  education: "Education",
  awareness: "Awareness",
  engagement: "Engagement",
  "myth-vs-fact": "Myth vs fact",
  "practical-guidance": "Practical guidance",
  "market-insight": "Market insight",
};

export const CONTENT_FORMATS = [
  "single-image",
  "carousel",
  "educational-caption",
] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export const CONTENT_FORMAT_LABELS: Record<ContentFormat, string> = {
  "single-image": "Single image",
  carousel: "Carousel",
  "educational-caption": "Educational caption",
};

export const CONTENT_TONES = [
  "educational",
  "conversational",
  "authoritative",
  "reassuring",
  "plain-spoken",
] as const;
export type ContentTone = (typeof CONTENT_TONES)[number];

export const CONTENT_TONE_LABELS: Record<ContentTone, string> = {
  educational: "Educational",
  conversational: "Conversational",
  authoritative: "Authoritative",
  reassuring: "Reassuring",
  "plain-spoken": "Plain-spoken",
};

export interface GenerationInputs {
  objective: ContentObjective;
  format: ContentFormat;
  tone: ContentTone;
}

export const GenerationInputsSchema = z.object({
  objective: z.enum(CONTENT_OBJECTIVES),
  format: z.enum(CONTENT_FORMATS),
  tone: z.enum(CONTENT_TONES),
});

export interface CarouselSlide {
  index: number;
  heading: string;
  body: string;
}

export const CarouselSlideSchema = z.object({
  index: z.number().int().min(1).max(LIMITS.carouselMax),
  heading: z.string().min(1).max(LIMITS.slideHeadingMax),
  body: z.string().min(1).max(LIMITS.slideBodyMax),
});

export const CarouselSchema = z
  .array(CarouselSlideSchema)
  .min(LIMITS.carouselMin)
  .max(LIMITS.carouselMax)
  .refine((slides) => slides.every((slide, position) => slide.index === position + 1), {
    message:
      "Slides must be 1-based and contiguous: slide.index must equal its position in the array",
  });

export interface ContentSource {
  publisher: string;
  url: string;
  publishedAt: IsoDateTime | null;
}

export const ContentSourceSchema = z.object({
  publisher: z.string().min(1).max(LIMITS.publisherMax),
  url: HTTP_URL_SCHEMA,
  publishedAt: ISO_DATE_TIME_SCHEMA.nullable(),
});

export interface GeneratedContentBody {
  contentTitle: string;
  angle: string;
  audienceInsight: string;
  hook: string;
  caption: string;
  carousel: CarouselSlide[];
  cta: string;
  hashtags: string[];
  sources: ContentSource[];
}

export interface GeneratedContent extends GeneratedContentBody {
  inputs: GenerationInputs;
}

export const GeneratedContentBodySchema = z.object({
  contentTitle: z.string().min(1).max(LIMITS.titleMax),
  angle: z.string().min(1).max(1000),
  audienceInsight: z.string().min(1).max(1500),
  hook: z.string().min(1).max(LIMITS.hookMax),
  caption: z.string().min(1).max(LIMITS.captionMax),
  carousel: CarouselSchema,
  cta: z.string().min(1).max(500),
  hashtags: z
    .array(z.string().min(1).max(60).regex(/^#?[\p{L}\p{N}_]+$/u, "Invalid hashtag"))
    .max(LIMITS.hashtagsMax),
  sources: z.array(ContentSourceSchema).min(1).max(10),
});

export function normaliseHashtags(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of raw) {
    const tag = entry.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!tag) continue;

    const key = tag.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(tag);
    if (result.length >= LIMITS.hashtagsMax) break;
  }

  return result;
}

export function formatHashtags(tags: readonly string[]): string {
  return tags.map((tag) => `#${tag}`).join(" ");
}

export function toGeneratedContent(
  body: GeneratedContentBody,
  inputs: GenerationInputs,
): GeneratedContent {
  return { ...body, hashtags: normaliseHashtags(body.hashtags), inputs };
}

/* ============================================================================
 * 5. ContentValidation
 * ========================================================================== */

export const VALIDATION_CHECK_KEYS = [
  "factualGrounding",
  "sourceConsistency",
  "audienceRelevance",
  "readability",
  "hookStrength",
  "clarity",
  "ctaRelevance",
  "brandSuitability",
] as const;
export type ValidationCheckKey = (typeof VALIDATION_CHECK_KEYS)[number];

export const VALIDATION_CHECK_LABELS: Record<ValidationCheckKey, string> = {
  factualGrounding: "Factual grounding",
  sourceConsistency: "Source consistency",
  audienceRelevance: "Audience relevance",
  readability: "Readability",
  hookStrength: "Hook strength",
  clarity: "Clarity",
  ctaRelevance: "CTA relevance",
  brandSuitability: "Brand suitability",
};

export interface ValidationCheck {
  score: number;
  note: string;
}

export const ValidationCheckSchema = z.object({
  score: z.number().int().min(0).max(100),
  note: z.string().max(600),
});

export interface ValidationChecks {
  factualGrounding: ValidationCheck;
  sourceConsistency: ValidationCheck;
  audienceRelevance: ValidationCheck;
  readability: ValidationCheck;
  hookStrength: ValidationCheck;
  clarity: ValidationCheck;
  ctaRelevance: ValidationCheck;
  brandSuitability: ValidationCheck;
}

export const ValidationChecksSchema = z.object({
  factualGrounding: ValidationCheckSchema,
  sourceConsistency: ValidationCheckSchema,
  audienceRelevance: ValidationCheckSchema,
  readability: ValidationCheckSchema,
  hookStrength: ValidationCheckSchema,
  clarity: ValidationCheckSchema,
  ctaRelevance: ValidationCheckSchema,
  brandSuitability: ValidationCheckSchema,
});

export const APPROVAL_RECOMMENDATIONS = ["approve", "needs-revision", "reject"] as const;
export type ApprovalRecommendation = (typeof APPROVAL_RECOMMENDATIONS)[number];

export interface ContentValidation {
  overallScore: number;
  checks: ValidationChecks;
  warnings: string[];
  unsupportedClaims: string[];
  suggestedCorrections: string[];
  approvalRecommendation: ApprovalRecommendation;
  blockingIssues: boolean;
}

export const ContentValidationSchema = z.object({
  overallScore: z.number().int().min(0).max(100),
  checks: ValidationChecksSchema,
  warnings: z.array(z.string().min(1).max(600)).max(20),
  unsupportedClaims: z.array(z.string().min(1).max(600)).max(20),
  suggestedCorrections: z.array(z.string().min(1).max(600)).max(20),
  approvalRecommendation: z.enum(APPROVAL_RECOMMENDATIONS),
  blockingIssues: z.boolean(),
});

export const VALIDATION_GATES = {
  factualGroundingBlockBelow: 60,
  approveMinOverall: 80,
  approveMinFactualGrounding: 75,
  needsRevisionMinOverall: 55,
} as const;

export function deriveBlockingIssues(
  checks: ValidationChecks,
  unsupportedClaims: readonly string[],
): boolean {
  return (
    unsupportedClaims.length > 0 ||
    checks.factualGrounding.score < VALIDATION_GATES.factualGroundingBlockBelow
  );
}

const RECOMMENDATION_SEVERITY: Record<ApprovalRecommendation, number> = {
  approve: 0,
  "needs-revision": 1,
  reject: 2,
};

export function deriveApprovalRecommendation(input: {
  checks: ValidationChecks;
  unsupportedClaims: readonly string[];
  blockingIssues: boolean;
  overallScore: number;
}): ApprovalRecommendation {
  if (input.blockingIssues || input.overallScore < VALIDATION_GATES.needsRevisionMinOverall) {
    return "reject";
  }
  if (
    input.overallScore < VALIDATION_GATES.approveMinOverall ||
    input.checks.factualGrounding.score < VALIDATION_GATES.approveMinFactualGrounding
  ) {
    return "needs-revision";
  }
  return "approve";
}

/**
 * Trust but clamp: the model's self-assessment is kept only where it is STRICTER than
 * our derivation. A model that reports `blockingIssues: false` while listing
 * unsupported claims cannot approve its own output.
 */
export function reconcileValidation(validation: ContentValidation): ContentValidation {
  const blockingIssues =
    deriveBlockingIssues(validation.checks, validation.unsupportedClaims) ||
    validation.blockingIssues;

  const derived = deriveApprovalRecommendation({
    checks: validation.checks,
    unsupportedClaims: validation.unsupportedClaims,
    blockingIssues,
    overallScore: validation.overallScore,
  });

  const approvalRecommendation =
    RECOMMENDATION_SEVERITY[derived] >= RECOMMENDATION_SEVERITY[validation.approvalRecommendation]
      ? derived
      : validation.approvalRecommendation;

  return { ...validation, blockingIssues, approvalRecommendation };
}

/* ============================================================================
 * 6. Persistence enums
 * ========================================================================== */

export const CONTENT_STATUSES = ["draft", "needs-review", "approved", "rejected"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const REVIEWERS = ["ai", "human"] as const;
export type Reviewer = (typeof REVIEWERS)[number];

export const REVIEW_DECISIONS = ["approved", "changes-requested", "rejected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const WORKFLOW_NAMES = ["MP-01", "MP-02", "MP-03"] as const;
export type WorkflowName = (typeof WORKFLOW_NAMES)[number];

export const WORKFLOW_RUN_STATUSES = ["running", "success", "error", "timeout"] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const WORKFLOW_TRIGGERS = ["manual", "webhook", "schedule"] as const;
export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];

export const WORKFLOW_STAGES = [
  "collect",
  "normalise",
  "filter",
  "dedupe",
  "rank",
  "analyse",
  "generate",
  "validate",
  "respond",
] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

/* ============================================================================
 * 7. UNTRUSTED BOUNDARY — MP-02 webhook request and response
 * ========================================================================== */

export const MP02_SIGNATURE_HEADER = "x-marketpulse-signature" as const;

export const LlmConfigSchema = z.object({
  baseUrl: HTTP_URL_SCHEMA.optional(),
  model: z.string().min(1).max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(256).max(32000).optional(),
});
export type LlmConfig = z.infer<typeof LlmConfigSchema>;

export const Mp02SourceSchema = z.object({
  publisher: z.string().min(1).max(LIMITS.publisherMax),
  feedUrl: HTTP_URL_SCHEMA,
  credibility: z.enum(NEWS_CREDIBILITY_LEVELS),
});
export type Mp02Source = z.infer<typeof Mp02SourceSchema>;

export const Mp02RequestSchema = z
  .object({
    requestId: z.string().min(1).max(128),
    newsItemId: z.string().min(1).max(128).optional(),
    objective: z.enum(CONTENT_OBJECTIVES),
    format: z.enum(CONTENT_FORMATS),
    tone: z.enum(CONTENT_TONES),
    freshnessWindowDays: z.number().int().min(1).max(365).optional(),
    maxItems: z.number().int().min(1).max(50).optional(),
    minRelevanceScore: z.number().int().min(0).max(100).optional(),
    sources: z.array(Mp02SourceSchema).min(1).max(LIMITS.sourcesPerRequestMax),
    llm: LlmConfigSchema.optional(),
  })
  .strict();
export type Mp02Request = z.infer<typeof Mp02RequestSchema>;

export const Mp02StageReportSchema = z.object({
  stage: z.enum(WORKFLOW_STAGES),
  status: z.enum(["ok", "skipped", "error"]),
  message: z.string().max(500).nullable(),
  itemCount: z.number().int().min(0),
});
export type Mp02StageReport = z.infer<typeof Mp02StageReportSchema>;

export const MP02_ERROR_CODES = [
  "INVALID_REQUEST",
  "UPSTREAM_UNAVAILABLE",
  "NO_RELEVANT_NEWS",
  "LLM_FAILED",
  "VALIDATION_FAILED",
  "INTERNAL_ERROR",
] as const;
export type Mp02ErrorCode = (typeof MP02_ERROR_CODES)[number];

const MP02_ERROR_MESSAGES: Record<Mp02ErrorCode, string> = {
  INVALID_REQUEST: "The generation request was rejected by the pipeline.",
  UPSTREAM_UNAVAILABLE: "A news source or the language model could not be reached.",
  NO_RELEVANT_NEWS: "No relevant property news was found in the selected window.",
  LLM_FAILED: "The language model returned an unusable result.",
  VALIDATION_FAILED: "Generated content failed factual or editorial validation.",
  INTERNAL_ERROR: "The generation pipeline failed unexpectedly.",
};

export function describeMp02Error(code: string): string {
  return (MP02_ERROR_CODES as readonly string[]).includes(code)
    ? MP02_ERROR_MESSAGES[code as Mp02ErrorCode]
    : "The generation service failed. Check the n8n execution log for this run.";
}

export const Mp02SuccessSchema = z
  .object({
    ok: z.literal(true),
    requestId: z.string().min(1).max(128),
    executionId: z.string().min(1).max(128).nullable(),
    generatedAt: ISO_DATE_TIME_SCHEMA,
    newsItems: z.array(NewsItemSchema).max(LIMITS.newsItemsPerResponseMax),
    selectedNewsItemId: z.string().min(1).max(128).nullable(),
    insight: InsightAnalysisSchema.nullable(),
    content: GeneratedContentBodySchema.nullable(),
    validation: ContentValidationSchema.nullable(),
    diagnostics: z.array(Mp02StageReportSchema).optional(),
  })
  .strict();

export const Mp02ErrorSchema = z
  .object({
    ok: z.literal(false),
    requestId: z.string().min(1).max(128).nullable(),
    executionId: z.string().min(1).max(128).nullable(),
    error: z
      .object({
        code: z.string().min(1).max(64),
        stage: z.enum(WORKFLOW_STAGES).nullable(),
        message: z.string().min(1).max(1000),
      })
      .strict(),
  })
  .strict();

export type Mp02Success = z.infer<typeof Mp02SuccessSchema>;
export type Mp02Error = z.infer<typeof Mp02ErrorSchema>;

export const Mp02ResponseSchema = z
  .union([Mp02SuccessSchema, Mp02ErrorSchema])
  .refine(
    (value) =>
      value.ok === false ||
      value.selectedNewsItemId === null ||
      value.newsItems.some((item) => item.id === value.selectedNewsItemId),
    {
      message: "selectedNewsItemId must reference an item in newsItems",
      path: ["selectedNewsItemId"],
    },
  )
  .refine(
    (value) =>
      value.ok === false ||
      value.content === null ||
      (value.validation !== null && value.selectedNewsItemId !== null),
    {
      message:
        "When content is present, validation and selectedNewsItemId must also be present",
      path: ["validation"],
    },
  )
  .refine(
    (value) =>
      value.ok === false ||
      value.validation === null ||
      value.validation.blockingIssues === false ||
      value.validation.approvalRecommendation !== "approve",
    {
      message: "Blocking issues cannot carry an 'approve' recommendation",
      path: ["validation", "approvalRecommendation"],
    },
  );

export type Mp02Response = z.infer<typeof Mp02ResponseSchema>;

export interface Mp02ParseIssue {
  path: string;
  message: string;
}

export type Mp02ParseResult =
  | { success: true; data: Mp02Success }
  | { success: false; data: Mp02Error | null; issues: Mp02ParseIssue[] };

/**
 * The ONLY sanctioned entry point for n8n output.
 * Handles a non-JSON body (an HTML error page, a truncated response) without throwing.
 */
export function parseMp02Body(rawBody: string): Mp02ParseResult {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return {
      success: false,
      data: null,
      issues: [{ path: "$", message: "Response body was not valid JSON" }],
    };
  }

  const parsed = Mp02ResponseSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      success: false,
      data: null,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    };
  }

  if (parsed.data.ok === false) {
    return {
      success: false,
      data: parsed.data,
      issues: [{ path: "$", message: parsed.data.error.message }],
    };
  }

  return { success: true, data: parsed.data };
}

/* ============================================================================
 * 8. Compile-time tripwires
 * ========================================================================== */

type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const CONTRACT_NEWS_ITEM: MutuallyAssignable<
  NewsItem,
  z.infer<typeof NewsItemSchema>
> = true;

export const CONTRACT_INSIGHT: MutuallyAssignable<
  InsightAnalysis,
  z.infer<typeof InsightAnalysisSchema>
> = true;

export const CONTRACT_CONTENT_BODY: MutuallyAssignable<
  GeneratedContentBody,
  z.infer<typeof GeneratedContentBodySchema>
> = true;

export const CONTRACT_VALIDATION: MutuallyAssignable<
  ContentValidation,
  z.infer<typeof ContentValidationSchema>
> = true;

export const CONTRACT_CHECK_KEYS: MutuallyAssignable<
  keyof ValidationChecks,
  ValidationCheckKey
> = true;
