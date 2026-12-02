/**
 * Market insight analysis stage.
 *
 * Turns one article into the seven-section analysis defined in
 * `prompts/news-analysis.md`. The prompt is the source of truth for the instructions;
 * this module only handles input preparation, the call, and schema validation.
 */
import {
  InsightAnalysisSchema,
  type InsightAnalysis,
  type MarketInsight,
  type NewsItem,
  toMarketInsight,
} from "@/lib/types";
import {
  chatJson,
  extractJson,
  loadPrompt,
  renderTemplate,
  splitPrompt,
  type LlmConfig,
} from "./llm";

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

  const raw = await chatJson({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
  });

  const parsed = InsightAnalysisSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InsightValidationError(
      "Market insight did not match the expected schema",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    );
  }

  const analysis: InsightAnalysis = parsed.data;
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
