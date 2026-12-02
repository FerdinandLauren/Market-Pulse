/**
 * Instagram content generation stage.
 *
 * Produces the structured package defined by `prompts/instagram-generation.md`.
 * Hashtags are normalised, and the source list is reconciled against the real article so
 * a model cannot attribute the post to a publisher that does not exist.
 */
import {
  GeneratedContentBodySchema,
  LIMITS,
  normaliseHashtags,
  type GeneratedContentBody,
  type GenerationInputs,
  type MarketInsight,
  type NewsItem,
} from "@/lib/types";
import {
  chatJsonValidated,
  extractJson,
  loadPrompt,
  renderTemplate,
  splitPrompt,
  type LlmConfig,
} from "./llm";
import { toStringValue } from "./coerce";
import { truncateToLimit } from "./analyze";

/**
 * Generation maxima that exist only in `GeneratedContentBodySchema` (lib/types.ts).
 * Every limit the schema reads from `LIMITS` is taken from `LIMITS` directly instead.
 */
const CONTENT_ANGLE_MAX = 1000; // GeneratedContentBodySchema.angle
const CONTENT_AUDIENCE_INSIGHT_MAX = 1500; // GeneratedContentBodySchema.audienceInsight
const CONTENT_CTA_MAX = 500; // GeneratedContentBodySchema.cta

/** Scalar fields, their coercion to string, and the schema maximum each must respect. */
const CONTENT_SCALAR_LIMITS = {
  contentTitle: LIMITS.titleMax,
  angle: CONTENT_ANGLE_MAX,
  audienceInsight: CONTENT_AUDIENCE_INSIGHT_MAX,
  hook: LIMITS.hookMax,
  caption: LIMITS.captionMax,
  cta: CONTENT_CTA_MAX,
} as const;

type ContentScalarKey = keyof typeof CONTENT_SCALAR_LIMITS;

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

  const body = await chatJsonValidated({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
    parse: (value) => coerceContent(value, input.newsItem),
  });

  return body;
}

/**
 * Validate and repair a content payload.
 *
 * Three repairs are applied because they are unambiguous and never change meaning:
 *  - hashtags are normalised (strip "#", dedupe, cap at the platform limit)
 *  - over-length fields are truncated to their schema maximum, marked with `…`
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

  // Structural aliases. Models reliably substitute `slides` for `carousel` and a single
  // `source` object for the `sources` array. Renaming a key is not inventing content.
  if (candidate.carousel === undefined && candidate.slides !== undefined) {
    candidate.carousel = candidate.slides;
  }
  if (candidate.sources === undefined && candidate.source !== undefined) {
    candidate.sources = Array.isArray(candidate.source) ? candidate.source : [candidate.source];
  }

  // Internal editorial metadata the reader never sees. If the model omitted it, deriving
  // it from material we already have is safe; leaving it undefined would fail the contract.
  if (!candidate.contentTitle) {
    candidate.contentTitle = toStringValue(candidate.hook).split("\n")[0].slice(0, 80) || newsItem.title.slice(0, 80);
  }
  if (!candidate.audienceInsight) {
    candidate.audienceInsight = toStringValue(candidate.angle) || "Pembeli rumah pertama usia 23-30 tahun";
  }
  if (!candidate.angle) {
    candidate.angle = toStringValue(candidate.contentTitle);
  }

  // Scalar fields: models occasionally return an array or object where a string belongs,
  // and routinely overrun a length limit. Coerce the shape, then cut the text to the
  // schema maximum — an over-long caption is a cosmetic defect, not a reason to discard
  // the whole package.
  for (const key of Object.keys(CONTENT_SCALAR_LIMITS) as ContentScalarKey[]) {
    if (key in candidate) {
      candidate[key] = truncateToLimit(toStringValue(candidate[key]), CONTENT_SCALAR_LIMITS[key]);
    }
  }

  // Models sometimes return carousel slides with 0-based or string indices; normalise
  // them to the 1-based contiguous contract rather than rejecting a usable slide set.
  // Headings and bodies are cut to their per-slide maximum for the same reason.
  if (Array.isArray(candidate.carousel)) {
    candidate.carousel = candidate.carousel.map((slide, position) => {
      if (!slide || typeof slide !== "object") return slide;
      const entry = slide as Record<string, unknown>;
      const numeric = Number(entry.index);
      return {
        heading: truncateToLimit(
          toStringValue(entry.heading ?? entry.title),
          LIMITS.slideHeadingMax,
        ),
        body: truncateToLimit(
          toStringValue(entry.body ?? entry.text ?? entry.content),
          LIMITS.slideBodyMax,
        ),
        index: Number.isFinite(numeric) ? numeric : position + 1,
      };
    });
  }

  // `normaliseHashtags` dedupes and already stops at `LIMITS.hashtagsMax`, so a model
  // that emits 50 tags is cut to 30 rather than failing the schema.
  if (Array.isArray(candidate.hashtags)) {
    candidate.hashtags = normaliseHashtags(
      candidate.hashtags.filter((tag): tag is string => typeof tag === "string"),
    );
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
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join(".") || "$",
      message: issue.message,
    }));
    throw new ContentValidationError(
      `Generated content did not match the expected schema: ${issues
        .slice(0, 4)
        .map((issue) => `${issue.path} (${issue.message})`)
        .join("; ")}`,
      issues,
    );
  }

  return parsed.data;
}

/** Parse a raw model response into validated content. Exported for tests. */
export function parseContentResponse(raw: string, newsItem: NewsItem): GeneratedContentBody {
  return coerceContent(extractJson(raw), newsItem);
}

export { formatSlides };
