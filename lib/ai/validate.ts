/**
 * Content quality validation stage.
 *
 * The model proposes a verdict; `reconcileValidation` (in lib/types.ts) has the final
 * say. This module additionally applies deterministic checks that a model cannot be
 * trusted to run on itself — for example, detecting numeric claims that appear nowhere
 * in the source. Those run even when the model says "approve".
 */
import {
  ContentValidationSchema,
  formatHashtags,
  reconcileValidation,
  type ContentValidation,
  type GeneratedContentBody,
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

export interface ValidateInput {
  newsItem: NewsItem;
  insight: MarketInsight;
  content: GeneratedContentBody;
  articleText?: string;
  freshnessWindowDays: number;
  config: LlmConfig;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export class ValidationParseError extends Error {
  constructor(
    message: string,
    readonly issues: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = "ValidationParseError";
  }
}

/**
 * Extract every number-bearing token from a text, so we can check it against the source.
 * Deliberately broad: false positives are surfaced as warnings, not blocking errors.
 */
export function extractNumericClaims(text: string): string[] {
  const matches = text.match(/\b\d+(?:[.,]\d+)?\s?(?:%|persen|juta|miliar|triliun|rb|ribu|tahun|bulan)?\b/gi);
  if (!matches) return [];
  return Array.from(new Set(matches.map((value) => value.trim().toLowerCase()))).filter(
    (value) => /\d/.test(value) && value.length > 1,
  );
}

/**
 * Deterministic grounding check: numbers in the post that do not appear in the source
 * material are suspicious and must be reported even if the model approved the content.
 */
export function findUnsourcedNumbers(
  content: GeneratedContentBody,
  sourceText: string,
): string[] {
  const sourceLower = sourceText.toLowerCase();
  const haystack = [
    content.hook,
    content.caption,
    content.cta,
    content.angle,
    ...content.carousel.map((slide) => `${slide.heading} ${slide.body}`),
  ].join(" ");

  return extractNumericClaims(haystack).filter((claim) => !sourceLower.includes(claim));
}

/** A post older than the freshness window is out of date for a news-driven feed. */
export function isStale(newsItem: NewsItem, freshnessWindowDays: number, now: Date): boolean {
  if (!newsItem.publishedAt) return false;
  const published = Date.parse(newsItem.publishedAt);
  if (Number.isNaN(published)) return false;
  const cutoff = now.getTime() - freshnessWindowDays * 24 * 60 * 60 * 1000;
  return published < cutoff;
}

/** Phrases that turn an educational post into an advertisement. */
const BANNED_PHRASES = [
  "wujudkan rumah impianmu",
  "solusi terbaik",
  "kesempatan emas",
  "jangan sampai kehabisan",
  "harga spesial",
  "yuk buruan",
  "dijamin untung",
  "pasti cuan",
];

/** Personalised financial advice patterns. */
const ADVICE_PATTERNS = [
  /\bkamu harus (ambil|beli|pilih)\b/i,
  /\bwajib (ambil|beli)\b/i,
  /\bpastikan kamu (beli|ambil)\b/i,
  /\bsegera (beli|ambil) rumah\b/i,
];

export interface DeterministicFindings {
  unsourcedNumbers: string[];
  bannedPhrases: string[];
  advicePhrases: string[];
  stale: boolean;
  missingAttribution: boolean;
}

export function runDeterministicChecks(
  input: Omit<ValidateInput, "config" | "fetchImpl">,
): DeterministicFindings {
  const { content, newsItem, articleText, freshnessWindowDays, now = new Date() } = input;

  const sourceText = [
    newsItem.title,
    newsItem.description,
    ...(input.insight.verifiedFacts ?? []),
    articleText ?? "",
  ].join(" \n ");

  const bodyText = [
    content.hook,
    content.caption,
    content.cta,
    ...content.carousel.map((slide) => `${slide.heading} ${slide.body}`),
  ].join(" \n ");

  const lower = bodyText.toLowerCase();

  return {
    unsourcedNumbers: findUnsourcedNumbers(content, sourceText),
    bannedPhrases: BANNED_PHRASES.filter((phrase) => lower.includes(phrase)),
    advicePhrases: ADVICE_PATTERNS.filter((pattern) => pattern.test(bodyText)).map((p) => p.source),
    stale: isStale(newsItem, freshnessWindowDays, now),
    // Attribution must name the publisher or link the article.
    missingAttribution: !(
      lower.includes(newsItem.publisher.toLowerCase()) ||
      bodyText.includes(newsItem.url)
    ),
  };
}

/**
 * Fold deterministic findings into the model's verdict.
 * Deterministic findings can only make the verdict stricter, never looser.
 */
export function applyDeterministicFindings(
  validation: ContentValidation,
  findings: DeterministicFindings,
  newsItem: NewsItem,
): ContentValidation {
  const warnings = [...validation.warnings];
  const unsupportedClaims = [...validation.unsupportedClaims];
  const suggestedCorrections = [...validation.suggestedCorrections];

  for (const claim of findings.unsourcedNumbers) {
    const entry = `Number "${claim}" does not appear in the source article`;
    if (!unsupportedClaims.includes(entry)) unsupportedClaims.push(entry);
  }
  for (const phrase of findings.bannedPhrases) {
    warnings.push(`Marketing phrase detected: "${phrase}"`);
  }
  for (const pattern of findings.advicePhrases) {
    warnings.push(`Possible personalised financial advice (pattern: ${pattern})`);
  }
  if (findings.stale) {
    warnings.push("The source article is older than the configured freshness window");
  }
  if (findings.missingAttribution) {
    warnings.push("The post does not clearly attribute the source article");
    suggestedCorrections.push(
      `Add an explicit source line naming the publisher and linking the article (${newsItem.publisher} — ${newsItem.url})`,
    );
  }

  // A missing citation is a factual-grounding failure, not a cosmetic one.
  const factualGrounding = findings.missingAttribution
    ? { ...validation.checks.factualGrounding, score: Math.min(validation.checks.factualGrounding.score, 55) }
    : validation.checks.factualGrounding;

  return reconcileValidation({
    ...validation,
    checks: { ...validation.checks, factualGrounding },
    warnings: Array.from(new Set(warnings)),
    unsupportedClaims: Array.from(new Set(unsupportedClaims)),
    suggestedCorrections: Array.from(new Set(suggestedCorrections)),
  });
}

export async function validateContent(input: ValidateInput): Promise<ContentValidation> {
  const prompt = await loadPrompt("content-validation");
  const { system, template } = splitPrompt(prompt);

  const user = renderTemplate(template, {
    title: input.newsItem.title,
    publisher: input.newsItem.publisher,
    url: input.newsItem.url,
    publishedAt: input.newsItem.publishedAt ?? "unknown",
    retrievedAt: input.newsItem.retrievedAt,
    freshnessWindowDays: String(input.freshnessWindowDays),
    accessibilityStatus: input.newsItem.accessibilityStatus,
    articleText: (input.articleText ?? input.newsItem.description ?? "").slice(0, 12_000),
    verifiedFacts: input.insight.verifiedFacts.map((fact) => `- ${fact}`).join("\n"),
    contentTitle: input.content.contentTitle,
    hook: input.content.hook,
    caption: input.content.caption,
    carousel: input.content.carousel
      .map((slide) => `${slide.index}. ${slide.heading} — ${slide.body}`)
      .join("\n"),
    cta: input.content.cta,
    hashtags: formatHashtags(input.content.hashtags),
    sources: input.content.sources.map((source) => `${source.publisher} ${source.url}`).join(", "),
  });

  const raw = await chatJson({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
  });

  const parsed = ContentValidationSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationParseError(
      "Validation response did not match the expected schema",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    );
  }

  const findings = runDeterministicChecks(input);
  return applyDeterministicFindings(reconcileValidation(parsed.data), findings, input.newsItem);
}

/** Parse + reconcile a raw validation response. Exported for tests and n8n parity. */
export function parseValidationResponse(raw: string): ContentValidation {
  const parsed = ContentValidationSchema.safeParse(extractJson(raw));
  if (!parsed.success) {
    throw new ValidationParseError(
      "Validation response did not match the expected schema",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    );
  }
  return reconcileValidation(parsed.data);
}
