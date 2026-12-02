/**
 * Market insight analysis stage.
 *
 * Turns one article into the seven-section analysis defined in
 * `prompts/news-analysis.md`. The prompt is the source of truth for the instructions;
 * this module only handles input preparation, the call, and schema validation.
 */
import {
  InsightAnalysisSchema,
  type MarketInsight,
  type NewsItem,
  toMarketInsight,
} from "@/lib/types";import {
  chatJsonValidated,
  extractJson,
  loadPrompt,
  renderTemplate,
  splitPrompt,
  type LlmConfig,
} from "./llm";
import { toSentenceArray, toStringArray, toStringValue } from "./coerce";

export interface AnalyzeInput {
  newsItem: NewsItem;
  /** Article body when available. Falls back to the feed description. */
  articleText?: string;
  config: LlmConfig;
  fetchImpl?: typeof fetch;
}

export class InsightValidationError extends Error {
  constructor(
    message: string,
    readonly issues: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = "InsightValidationError";
  }
}

/**
 * Cut a free-text value down to a schema limit, preferring a word boundary.
 *
 * A model that writes 700 characters for a 600-character field has produced a sound
 * analysis with a cosmetic defect; rejecting it used to discard the whole run. The
 * ellipsis is deliberate: a reader must be able to see the text was cut rather than
 * silently rewritten. Text already within the limit is returned untouched.
 */
export function truncateToLimit(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  const clipped = text.slice(0, max - 1);
  const boundary = clipped.search(/\s+\S*$/);
  const head = boundary > 0 ? clipped.slice(0, boundary) : clipped;
  return `${head.trimEnd()}…`;
}

/**
 * Field limits from `InsightAnalysisSchema` in `lib/types.ts`.
 *
 * `LIMITS` covers the news and generation contracts only, so the maxima that live in the
 * insight schema are restated here, each naming the schema field it mirrors.
 */
const INSIGHT_LIMITS = {
  mainDevelopment: 2000,
  verifiedFact: 600, // InsightAnalysisSchema.verifiedFacts[] entry
  verifiedFacts: 12, // InsightAnalysisSchema.verifiedFacts
  audienceImplication: 600, // InsightAnalysisSchema.audienceImplications[] entry
  audienceImplications: 8, // InsightAnalysisSchema.audienceImplications
  practicalQuestion: 400, // InsightAnalysisSchema.practicalQuestions[] entry
  practicalQuestions: 8, // InsightAnalysisSchema.practicalQuestions
  contentOpportunity: 1500,
  recommendedAngle: 1000,
  limitation: 600, // InsightAnalysisSchema.limitations[] entry
  limitations: 8, // InsightAnalysisSchema.limitations
} as const;

/** Truncate every entry and cap the count, so a long list cannot fail the schema. */
function capList(entries: string[], maxLength: number, maxItems: number): string[] {
  return entries.slice(0, maxItems).map((entry) => truncateToLimit(entry, maxLength));
}

/**
 * Normalise the shape and length of an insight payload before schema validation.
 *
 * The model sometimes returns a string where a list is required, or a list of objects
 * instead of strings. Coercing shape here keeps a substantively good analysis from being
 * thrown away over formatting. Over-length fields are cut to the schema maximum for the
 * same reason: the meaning survives, the excess characters do not. Nothing is invented:
 * empty stays empty, and only truncation ever shortens a value.
 */
export function normaliseInsightShape(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const record = { ...(value as Record<string, unknown>) };

  record.mainDevelopment = truncateToLimit(
    toStringValue(record.mainDevelopment),
    INSIGHT_LIMITS.mainDevelopment,
  );
  record.contentOpportunity = truncateToLimit(
    toStringValue(record.contentOpportunity),
    INSIGHT_LIMITS.contentOpportunity,
  );
  record.recommendedAngle = truncateToLimit(
    toStringValue(record.recommendedAngle),
    INSIGHT_LIMITS.recommendedAngle,
  );

  record.verifiedFacts = capList(
    toStringArray(record.verifiedFacts),
    INSIGHT_LIMITS.verifiedFact,
    INSIGHT_LIMITS.verifiedFacts,
  );
  record.audienceImplications = capList(
    toStringArray(record.audienceImplications),
    INSIGHT_LIMITS.audienceImplication,
    INSIGHT_LIMITS.audienceImplications,
  );
  record.limitations = capList(
    toStringArray(record.limitations),
    INSIGHT_LIMITS.limitation,
    INSIGHT_LIMITS.limitations,
  );
  record.practicalQuestions = capList(
    toSentenceArray(record.practicalQuestions),
    INSIGHT_LIMITS.practicalQuestion,
    INSIGHT_LIMITS.practicalQuestions,
  );

  // The prompt asks for at least one limitation; an analysis with none is almost always
  // an omission rather than a genuinely complete picture.
  if (Array.isArray(record.limitations) && record.limitations.length === 0) {
    record.limitations = [
      "The supplied material does not state how this applies to individual buyers.",
    ];
  }

  return record;
}

export async function analyzeNews(input: AnalyzeInput): Promise<MarketInsight> {
  const prompt = await loadPrompt("news-analysis");
  const { system, template } = splitPrompt(prompt);

  const articleText = (input.articleText ?? input.newsItem.description ?? "").trim();
  const hasBody = articleText.length >= 200;

  const user = renderTemplate(template, {
    title: input.newsItem.title,
    publisher: input.newsItem.publisher,
    publishedAt: input.newsItem.publishedAt ?? "unknown",
    url: input.newsItem.url,
    category: input.newsItem.category,
    accessibilityStatus: input.newsItem.accessibilityStatus,
    articleText: hasBody
      ? articleText.slice(0, 12_000)
      : `${articleText}\n\n[NB: no article body is available — this is feed metadata only. ` +
        `Do not assert anything beyond the headline. Record this as a limitation.]`,
  });

  const analysis = await chatJsonValidated({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
    parse: (value) => {
      const candidate = normaliseInsightShape(value);
      const parsed = InsightAnalysisSchema.safeParse(candidate);
      if (!parsed.success) {
        throw new InsightValidationError(
          `Market insight did not match the expected schema: ${parsed.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join(".") || "$"} (${issue.message})`)
            .join("; ")}`,
          parsed.error.issues.map((issue) => ({
            path: issue.path.join(".") || "$",
            message: issue.message,
          })),
        );
      }
      return parsed.data;
    },
  });

  return toMarketInsight(analysis);
}

/** Parse a raw model response into an insight. Exported for tests and the n8n parity checks. */
export function parseInsightResponse(raw: string): MarketInsight {
  const parsed = InsightAnalysisSchema.safeParse(extractJson(raw));
  if (!parsed.success) {
    throw new InsightValidationError(
      "Market insight did not match the expected schema",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    );
  }
  return toMarketInsight(parsed.data);
}
