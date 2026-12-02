/**
 * Instagram content generation stage.
 *
 * Produces the structured package defined by `prompts/instagram-generation.md`.
 * Hashtags are normalised, and the source list is reconciled against the real article so
 * a model cannot attribute the post to a publisher that does not exist.
 */
import {
  GeneratedContentBodySchema,
  normaliseHashtags,
  type GeneratedContentBody,
  type GenerationInputs,
  type MarketInsight,
  type NewsItem,
} from "@/lib/types";
import {
  chatJson,
  extractJson,
  loadPrompt,
  renderTemplate,
  splitPrompt,
  type LlmConfig,
} from "./llm";

export interface GenerateInput {
  newsItem: NewsItem;
  insight: MarketInsight;
  inputs: GenerationInputs;
  config: LlmConfig;
  fetchImpl?: typeof fetch;
}

export class ContentValidationError extends Error {
  constructor(
    message: string,
    readonly issues: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = "ContentValidationError";
  }
}

function formatSlides(slides: GeneratedContentBody["carousel"]): string {
  return slides.map((slide) => `${slide.index}. ${slide.heading} — ${slide.body}`).join("\n");
}

export async function generateContent(input: GenerateInput): Promise<GeneratedContentBody> {
  const prompt = await loadPrompt("instagram-generation");
  const { system, template } = splitPrompt(prompt);

  const user = renderTemplate(template, {
    title: input.newsItem.title,
    publisher: input.newsItem.publisher,
    url: input.newsItem.url,
    publishedAt: input.newsItem.publishedAt ?? "unknown",
    category: input.newsItem.category,
    verifiedFacts: input.insight.verifiedFacts.map((fact) => `- ${fact}`).join("\n"),
    mainDevelopment: input.insight.mainDevelopment,
    audienceImplications: input.insight.audienceImplications.map((line) => `- ${line}`).join("\n"),
    practicalQuestions: input.insight.practicalQuestions.map((line) => `- ${line}`).join("\n"),
    recommendedAngle: input.insight.recommendedAngle,
    limitations: input.insight.limitations.map((line) => `- ${line}`).join("\n"),
    objective: input.inputs.objective,
    format: input.inputs.format,
    tone: input.inputs.tone,
  });

  const raw = await chatJson({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
  });

  return coerceContent(raw, input.newsItem);
}

/**
 * Validate and repair a content payload.
 *
 * Two repairs are applied because they are unambiguous and never change meaning:
 *  - hashtags are normalised (strip "#", dedupe)
 *  - the cited source is forced to the real article, so attribution cannot drift
 * Anything else failing validation is a hard error.
 */
export function coerceContent(raw: unknown, newsItem: NewsItem): GeneratedContentBody {
  if (!raw || typeof raw !== "object") {
    throw new ContentValidationError("Content response was not an object", [
      { path: "$", message: "Expected a JSON object" },
    ]);
  }

  const candidate = { ...(raw as Record<string, unknown>) };

  if (Array.isArray(candidate.hashtags)) {
    candidate.hashtags = normaliseHashtags(candidate.hashtags.filter((tag): tag is string => typeof tag === "string"));
  }

  // Attribution is a fact about the world, not a creative choice.
  candidate.sources = [
    {
      publisher: newsItem.publisher,
      url: newsItem.url,
      publishedAt: newsItem.publishedAt,
    },
  ];

  const parsed = GeneratedContentBodySchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ContentValidationError(
      "Generated content did not match the expected schema",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    );
  }

  return parsed.data;
}

/** Parse a raw model response into validated content. Exported for tests. */
export function parseContentResponse(raw: string, newsItem: NewsItem): GeneratedContentBody {
  return coerceContent(extractJson(raw), newsItem);
}

export { formatSlides };
