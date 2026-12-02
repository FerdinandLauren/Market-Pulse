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
  VALIDATION_CHECK_KEYS,
  type ContentValidation,
  type GeneratedContentBody,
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
import { toStringArray, toStringValue } from "./coerce";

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

const APPROVAL_ALIASES: Record<string, string> = {
  approve: "approve",
  approved: "approve",
  "needs-revision": "needs-revision",
  "needs revision": "needs-revision",
  needs_revision: "needs-revision",
  revise: "needs-revision",
  reject: "reject",
  rejected: "reject",
};

/**
 * Schema limits for the free-text fields of `ContentValidation`.
 *
 * `LIMITS` in lib/types.ts carries no entry for these two — `ContentValidationSchema`
 * hardcodes them — so they are mirrored here and must track that schema.
 */
const VALIDATION_NOTE_MAX = 600;
const VALIDATION_LIST_MAX = 20;

const OUT_OF_RANGE_NOTE = "Validator returned an out-of-range score";
const MISSING_BLOCKING_FLAG_WARNING =
  "The validator omitted blockingIssues, so this result is treated as blocked";

/** Key names models use instead of `checks`. */
const CHECK_ALIASES = ["checks", "scores", "evaluations", "checkResults"] as const;

/**
 * Cut a free-text value down to a schema limit, preferring a word boundary.
 *
 * An over-length note is a cosmetic defect in an otherwise sound validation; rejecting it
 * used to discard a whole 104-second generation. The ellipsis is deliberate: a reviewer
 * must be able to see the text was cut rather than silently rewritten.
 */
function truncateForSchema(text: string, max: number): string {
  if (text.length <= max) return text;
  const clipped = text.slice(0, max - 1);
  const boundary = clipped.search(/\s+\S*$/);
  const head = boundary > 0 ? clipped.slice(0, boundary) : clipped;
  return `${head.trimEnd()}…`;
}

/** Coerce a list, truncating each entry and capping the count instead of failing on it. */
function truncateList(value: unknown): string[] {
  return toStringArray(value)
    .map((entry) => truncateForSchema(entry, VALIDATION_NOTE_MAX))
    .slice(0, VALIDATION_LIST_MAX);
}

/**
 * A score outside [0,100] is untrusted, not merely "too high": clamping 500 up to 100
 * would turn a garbage response into a perfect approval, which is the one place this
 * normaliser would otherwise fail open.
 */
function normaliseScore(value: unknown): { score: number; outOfRange: boolean } {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return { score: 0, outOfRange: false };
  if (numeric < 0 || numeric > 100) return { score: 0, outOfRange: true };
  return { score: Math.round(numeric), outOfRange: false };
}

/**
 * Locate the checks object, tolerating the key names and shapes models actually return.
 *
 * Returns an empty object when none is present. The eight keys are then synthesised as 0
 * below, so a response that omitted `checks` entirely fails closed instead of aborting
 * the whole generation on a schema error.
 */
function collectChecks(record: Record<string, unknown>): Record<string, unknown> {
  for (const alias of CHECK_ALIASES) {
    const raw = record[alias];
    if (!raw || typeof raw !== "object") continue;

    if (!Array.isArray(raw)) return { ...(raw as Record<string, unknown>) };

    // A flat array of {name|check|key, score, note}.
    const collected: Record<string, unknown> = {};
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const name = String(item.name ?? item.check ?? item.key ?? "").trim();
      if (name) collected[name] = item;
    }
    return collected;
  }

  return {};
}

/**
 * Normalise the shape of a validation payload before schema validation.
 *
 * Models return check scores as bare numbers, notes as arrays, and approval verdicts as
 * "Approved". Normalising shape is safe; normalising the *verdict* is not, so the
 * verdict is only lowercased and mapped to the canonical enum — the reconciliation step
 * still decides the final answer.
 */
export function normaliseValidationShape(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;

  const record = { ...(value as Record<string, unknown>) };

  record.overallScore = normaliseScore(record.overallScore).score;

  const rawChecks = collectChecks(record);

  for (const key of Object.keys(rawChecks)) {
    const entry = rawChecks[key];
    if (typeof entry === "number") {
      const scored = normaliseScore(entry);
      rawChecks[key] = {
        score: scored.score,
        note: scored.outOfRange ? OUT_OF_RANGE_NOTE : "",
      };
      continue;
    }
    if (entry && typeof entry === "object") {
      const check = { ...(entry as Record<string, unknown>) };
      const scored = normaliseScore(check.score);
      check.score = scored.score;
      check.note = truncateForSchema(
        scored.outOfRange ? OUT_OF_RANGE_NOTE : toStringValue(check.note),
        VALIDATION_NOTE_MAX,
      );
      rawChecks[key] = check;
    }
  }

  // Every one of the eight checks is required. A missing check is recorded as 0 with
  // an explicit note rather than being invented — 0 fails closed, which is the safe
  // direction when the validator did not assess something.
  for (const key of VALIDATION_CHECK_KEYS) {
    if (!(key in rawChecks)) {
      rawChecks[key] = { score: 0, note: "Not assessed by the validator" };
    }
  }

  record.checks = rawChecks;

  const warnings = truncateList(record.warnings);
  record.warnings = warnings;
  record.unsupportedClaims = truncateList(record.unsupportedClaims);
  record.suggestedCorrections = truncateList(record.suggestedCorrections);

  // Accept common aliases for the verdict before mapping.
  const verdictSource =
    record.approvalRecommendation ?? record.recommendation ?? record.verdict ?? record.approval;
  if (typeof verdictSource === "string") {
    const normalised = verdictSource.trim().toLowerCase();
    record.approvalRecommendation = APPROVAL_ALIASES[normalised] ?? normalised;
  }

  if (typeof record.blockingIssues === "string") {
    record.blockingIssues = /^(true|yes|1)$/i.test(record.blockingIssues.trim());
  }
  if (record.blockingIssues === undefined) {
    // Derived later by reconcileValidation; a missing flag must not read as "clean". The
    // reviewer still needs to know *why* it blocked, so the reason travels with the result.
    record.blockingIssues = true;
    record.warnings = [MISSING_BLOCKING_FLAG_WARNING, ...warnings].slice(0, VALIDATION_LIST_MAX);
  }

  return record;
}

/**
 * Extract every number-bearing token from a text, so we can check it against the source.
 *
 * Deliberately broad, but two classes of token are not claims and are skipped:
 *  - a bare four-digit year (1950–2099), which is a date, not a quantity
 *  - a long digit run (6+ digits), which is an identifier: an article id, a phone number
 * Both produced real false positives: a citation's publication date and the digits inside
 * the source URL were reported as unsupported claims.
 */
export function extractNumericClaims(text: string): string[] {
  const matches = text.match(
    /\b\d+(?:[.,]\d+)*\s?(?:%|persen|juta|miliar|triliun|rb|ribu|tahun|bulan|unit|rumah|orang)?\b/gi,
  );
  if (!matches) return [];

  const claims = matches
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0)
    .filter((value) => {
      const digits = value.replace(/[^\d]/g, "");
      // A bare four-digit year is a date. "2026 unit" is a quantity and must survive.
      const hasUnitSuffix = value !== digits;
      if (!hasUnitSuffix && /^(19|20)\d{2}$/.test(digits)) return false;
      // A long digit run is an identifier, not a quantity.
      if (!hasUnitSuffix && digits.length >= 6) return false;
      return true;
    });

  return Array.from(new Set(claims));
}

/**
 * Domain anchors used to decide whether a number is being used in the *same sense* as the
 * same number in the source. Two tiers, because they do not carry equal weight: `persen`
 * and `tahun` attach to any quantity, so a 5% price rise would "agree" with a 5% mortgage
 * rate on `persen` alone — which is the defect this check exists to catch. Only a shared
 * topic anchor licenses the number.
 */
const TOPIC_ANCHORS = [
  "bunga",
  "kpr",
  "cicilan",
  "angsuran",
  "dp",
  "uang muka",
  "harga",
  "rumah",
  "subsidi",
  "flpp",
  "tenor",
] as const;

const UNIT_ANCHORS = ["persen", "tahun"] as const;

/** Word boundaries so "dp" cannot match inside another word, and "uang muka" spans a space. */
function buildAnchorPattern(anchor: string): RegExp {
  return new RegExp(`\\b${anchor.replace(/\s+/g, "\\s+")}\\b`, "i");
}

const TOPIC_ANCHOR_PATTERNS = TOPIC_ANCHORS.map((anchor) => ({
  anchor,
  pattern: buildAnchorPattern(anchor),
}));

const UNIT_ANCHOR_PATTERNS = UNIT_ANCHORS.map((anchor) => ({
  anchor,
  pattern: buildAnchorPattern(anchor),
}));

function anchorsIn(text: string, patterns: ReadonlyArray<{ anchor: string; pattern: RegExp }>): Set<string> {
  const found = new Set<string>();
  for (const { anchor, pattern } of patterns) {
    if (pattern.test(text)) found.add(anchor);
  }
  return found;
}

function topicAnchorsIn(text: string): Set<string> {
  return anchorsIn(text, TOPIC_ANCHOR_PATTERNS);
}

function unitAnchorsIn(text: string): Set<string> {
  return anchorsIn(text, UNIT_ANCHOR_PATTERNS);
}

function sharesAny(left: Set<string>, right: Set<string>): boolean {
  for (const entry of left) {
    if (right.has(entry)) return true;
  }
  return false;
}

/** A number's context is the sentence it sits in, so grounding is decided per sentence. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * The numeric part of a claim: "2 juta" → "2", "4,5%" → "4,5", "350,000" → "350".
 *
 * A separator followed by exactly three digits is a thousands group, not a decimal, so it
 * is stripped here and re-allowed by `wholeTokenPattern`. Without this, a post writing
 * "350,000" and a source writing "350.000" were treated as different quantities.
 */
function numericCore(claim: string): string {
  const match = claim.match(/\d+(?:[.,]\d+)*/);
  if (!match) return claim;
  return match[0].replace(/(?:[.,]\d{3})+$/, "");
}

/**
 * A whole-token matcher for the numeric core. Digits and decimal/thousands separators on
 * either side disqualify the match, so "25" cannot be satisfied by the year "2025" and
 * "5" cannot be satisfied by the "5" inside "4,5".
 *
 * Thousands groups in either notation are allowed, so "350 ribu" is grounded by
 * "350.000 unit" and by "350,000 unit".
 */
function wholeTokenPattern(core: string): RegExp {
  const escaped = core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\d.,])${escaped}(?:[.,]\\d{3})*(?![\\d.,])`);
}

/**
 * A claim is grounded only when the source uses the same number *about the same thing*.
 * Where the post names a topic and the source sentence carrying that number names a
 * different one, the number was reused in another sense. A source sentence with no topic
 * anchor at all is genuinely ambiguous, so the claim is reported: a false positive is a
 * warning a human can dismiss, a false negative is a published fabrication.
 */
function isClaimGrounded(
  claim: string,
  claimSentence: string,
  sourceSentences: readonly string[],
): boolean {
  const pattern = wholeTokenPattern(numericCore(claim));
  const matching = sourceSentences.filter((sentence) => pattern.test(sentence));
  if (matching.length === 0) return false;

  const claimTopics = topicAnchorsIn(claimSentence);
  if (claimTopics.size > 0) {
    // The post names a subject: the source sentence carrying the number must either name
    // it too, or name no subject at all. A source fragment like "Kuota 100.000 unit belum
    // terserap" inherits its subject from the previous sentence, so it is not a conflict.
    // A sentence that *does* name a different subject is a conflict: that is how a 5%
    // price rise was licensing a 5% mortgage rate.
    return matching.some((sentence) => {
      const sourceTopics = topicAnchorsIn(sentence);
      return sourceTopics.size === 0 || sharesAny(claimTopics, sourceTopics);
    });
  }

  // No topic anchor, so the number carries no subject of its own. Fall back to the unit:
  // "5 persen" must not be licensed by a bare "5" measured in something else.
  const claimUnits = unitAnchorsIn(claimSentence);
  if (claimUnits.size === 0) return true;
  return matching.some((sentence) => {
    const sourceUnits = unitAnchorsIn(sentence);
    return sourceUnits.size === 0 || sharesAny(claimUnits, sourceUnits);
  });
}

export interface AttributionContext {
  publisher: string;
  url: string;
}

/**
 * Deterministic grounding check: numbers in the post that do not appear in the source
 * material are suspicious and must be reported even if the model approved the content.
 *
 * A sentence that is attribution — it names the publisher or links the article — is
 * exempt. The date and id inside a citation are not claims about the world, and reporting
 * them produced four false positives on a real post that ended with
 * "Sumber: detikProperti, 27 November 2026 — https://…".
 */
export function findUnsourcedNumbers(
  content: GeneratedContentBody,
  sourceText: string,
  attribution?: AttributionContext,
): string[] {
  const sourceSentences = splitSentences(sourceText);
  const bodyText = [
    content.hook,
    content.caption,
    content.cta,
    content.angle,
    ...content.carousel.map((slide) => `${slide.heading} ${slide.body}`),
  ].join(" \n ");

  const publisherLower = attribution?.publisher.toLowerCase() ?? "";
  const urlLower = attribution?.url.toLowerCase() ?? "";

  /**
   * Cut an attribution clause off the end of a sentence.
   *
   * Exempting the whole sentence was wrong: a caption written as one long line containing
   * "Sumber: detikProperti" exempted every number in it, including a fabricated rate. Only
   * the citation tail is exempt.
   */
  const stripAttribution = (sentence: string): string => {
    let result = sentence;
    const markers = ["sumber:", "source:", "sumber ", "ref:", "referensi:"];
    for (const marker of markers) {
      const index = result.toLowerCase().indexOf(marker);
      if (index > 0) result = result.slice(0, index);
    }
    const urlIndex = result.toLowerCase().indexOf("http");
    if (urlIndex > 0) result = result.slice(0, urlIndex);
    if (urlLower) {
      const sourceIndex = result.toLowerCase().indexOf(urlLower);
      if (sourceIndex > 0) result = result.slice(0, sourceIndex);
    }
    if (publisherLower.length > 3) {
      const publisherIndex = result.toLowerCase().indexOf(publisherLower);
      if (publisherIndex > 0) result = result.slice(0, publisherIndex);
    }
    return result.trim();
  };

  const reported = new Set<string>();
  for (const sentence of splitSentences(bodyText)) {
    const claimText = stripAttribution(sentence);
    if (!claimText) continue;
    for (const claim of extractNumericClaims(claimText)) {
      if (!isClaimGrounded(claim, claimText, sourceSentences)) reported.add(claim);
    }
  }

  return Array.from(reported);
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
    unsourcedNumbers: findUnsourcedNumbers(content, sourceText, {
      publisher: newsItem.publisher,
      url: newsItem.url,
    }),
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

  // A missing citation is a factual-grounding failure, not a cosmetic one. Banned marketing
  // phrases are a brand-suitability failure, and they also undercut grounding because an
  // advertisement's claims are not sourced. Every cap is a Math.min, so findings can only
  // ever tighten a score.
  let factualGroundingScore = validation.checks.factualGrounding.score;
  if (findings.missingAttribution) factualGroundingScore = Math.min(factualGroundingScore, 55);
  if (findings.bannedPhrases.length > 0) factualGroundingScore = Math.min(factualGroundingScore, 70);

  let brandSuitabilityScore = validation.checks.brandSuitability.score;
  if (findings.bannedPhrases.length > 0) brandSuitabilityScore = Math.min(brandSuitabilityScore, 50);

  // Personalised financial advice is a regulated-content risk in Indonesia: it must never
  // auto-approve, regardless of how well the model scored the post.
  const blockingIssues = findings.advicePhrases.length > 0 || validation.blockingIssues;

  return reconcileValidation({
    ...validation,
    checks: {
      ...validation.checks,
      factualGrounding: { ...validation.checks.factualGrounding, score: factualGroundingScore },
      brandSuitability: { ...validation.checks.brandSuitability, score: brandSuitabilityScore },
    },
    blockingIssues,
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

  const parsed = await chatJsonValidated({
    config: input.config,
    system,
    user,
    fetchImpl: input.fetchImpl,
    parse: (value) => {
      const result = ContentValidationSchema.safeParse(normaliseValidationShape(value));
      if (!result.success) {
        throw new ValidationParseError(
          `Validation response did not match the expected schema: ${result.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join(".") || "$"} (${issue.message})`)
            .join("; ")}`,
          result.error.issues.map((issue) => ({
            path: issue.path.join(".") || "$",
            message: issue.message,
          })),
        );
      }
      return result.data;
    },
  });

  const findings = runDeterministicChecks(input);
  return applyDeterministicFindings(reconcileValidation(parsed), findings, input.newsItem);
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
