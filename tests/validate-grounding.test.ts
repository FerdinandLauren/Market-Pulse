/**
 * Regression tests for the factual-grounding defects found in lib/ai/validate.ts.
 *
 * Each test is named after the bug it locks down and asserts the original reproduction.
 * These are the checks that stand between a model's self-assessment and published output,
 * so the failures they cover were all failures in the unsafe direction.
 */
import { describe, expect, it } from "vitest";
import {
  ContentValidationSchema,
  reconcileValidation,
  toMarketInsight,
  VALIDATION_CHECK_KEYS,
  type ContentValidation,
  type GeneratedContentBody,
  type MarketInsight,
  type NewsItem,
  type ValidationChecks,
} from "@/lib/types";
import {
  applyDeterministicFindings,
  extractNumericClaims,
  findUnsourcedNumbers,
  normaliseValidationShape,
  runDeterministicChecks,
  type DeterministicFindings,
} from "@/lib/ai/validate";

function checks(factualGrounding = 90, others = 90): ValidationChecks {
  return {
    factualGrounding: { score: factualGrounding, note: "test" },
    sourceConsistency: { score: others, note: "test" },
    audienceRelevance: { score: others, note: "test" },
    readability: { score: others, note: "test" },
    hookStrength: { score: others, note: "test" },
    clarity: { score: others, note: "test" },
    ctaRelevance: { score: others, note: "test" },
    brandSuitability: { score: others, note: "test" },
  };
}

function validation(overrides: Partial<ContentValidation> = {}): ContentValidation {
  return {
    overallScore: 90,
    checks: checks(),
    warnings: [],
    unsupportedClaims: [],
    suggestedCorrections: [],
    approvalRecommendation: "approve",
    blockingIssues: false,
    ...overrides,
  };
}

function content(overrides: Partial<GeneratedContentBody> = {}): GeneratedContentBody {
  return {
    contentTitle: "Bunga KPR",
    angle: "Angle",
    audienceInsight: "Insight",
    hook: "",
    caption: "",
    carousel: [],
    cta: "",
    hashtags: [],
    sources: [{ publisher: "Kompas", url: "https://example.com/a", publishedAt: null }],
    ...overrides,
  };
}

const newsItem: NewsItem = {
  id: "n1",
  title: "Harga rumah naik",
  publisher: "Kompas",
  url: "https://example.com/a",
  publishedAt: "2026-12-01T00:00:00.000Z",
  retrievedAt: "2026-12-02T00:00:00.000Z",
  description: "Harga rumah naik 5 persen pada kuartal ini.",
  category: "property-prices-affordability",
  credibility: "major-publisher",
  relevanceScore: 80,
  accessibilityStatus: "full",
  facts: [],
  isRelevant: true,
  dedupeHash: "abcdefgh12345678",
};

const insight: MarketInsight = toMarketInsight({
  mainDevelopment: "Harga rumah naik.",
  verifiedFacts: ["Harga rumah naik 5 persen pada kuartal ini."],
  audienceImplications: ["Beban pembeli bertambah."],
  practicalQuestions: ["Apakah KPR masih terjangkau?"],
  contentOpportunity: "Bahas dampaknya.",
  recommendedAngle: "Sudut pandang pembeli.",
  limitations: ["Tidak ada data per kota."],
});

const noFindings: DeterministicFindings = {
  unsourcedNumbers: [],
  bannedPhrases: [],
  advicePhrases: [],
  stale: false,
  missingAttribution: false,
};

/** Parse a raw payload the way validateContent does, so schema limits are exercised. */
function parseShape(value: unknown): ContentValidation {
  return ContentValidationSchema.parse(normaliseValidationShape(value));
}

describe("bug 1: single-digit numbers are extracted", () => {
  it("keeps single-digit claims instead of dropping them", () => {
    expect(extractNumericClaims("3% dan 7 hari dan 2 juta")).toEqual(["3", "7", "2 juta"]);
  });

  it("reports an invented single-digit interest rate", () => {
    const result = findUnsourcedNumbers(
      content({ caption: "Bunga KPR sekarang 7 persen" }),
      "Harga rumah naik 5 persen pada kuartal ini.",
    );
    expect(result.some((claim) => claim.startsWith("7"))).toBe(true);
  });
});

describe("bug 2: substring matching let an invented claim pass", () => {
  it("does not let a 5% price growth license a 5% mortgage rate", () => {
    const result = findUnsourcedNumbers(
      content({ caption: "Bunga KPR sekarang 5 persen" }),
      "Harga rumah naik 5 persen pada kuartal ini.",
    );
    expect(result.some((claim) => claim.startsWith("5"))).toBe(true);
  });

  it("does not let the year 2025 license a 25% rate", () => {
    const result = findUnsourcedNumbers(
      content({ caption: "Bunga KPR 25% tahun depan" }),
      "Sepanjang 2025 harga rumah naik",
    );
    expect(result.some((claim) => claim.startsWith("25"))).toBe(true);
  });

  it("still grounds a claim that the source makes about the same subject", () => {
    const result = findUnsourcedNumbers(
      content({ caption: "Bunga KPR sekarang 5 persen" }),
      "Bunga KPR turun menjadi 5 persen bulan ini.",
    );
    expect(result).toEqual([]);
  });

  it("still reports a number that appears nowhere in the source", () => {
    const result = findUnsourcedNumbers(
      content({ caption: "Bunga KPR sekarang 5 persen" }),
      "Bunga KPR turun bulan ini.",
    );
    expect(result.some((claim) => claim.startsWith("5"))).toBe(true);
  });
});

describe("bug 3: banned phrases and personalised advice never block", () => {
  const adPost = content({
    caption:
      "Dijamin untung! Kamu harus beli rumah sekarang. Sumber: Kompas https://example.com/a",
  });

  it("treats personalised advice as a blocking issue", () => {
    const findings = runDeterministicChecks({
      newsItem,
      insight,
      content: adPost,
      articleText: newsItem.description,
      freshnessWindowDays: 7,
      now: new Date("2026-12-02T00:00:00.000Z"),
    });

    expect(findings.advicePhrases.length).toBeGreaterThan(0);

    const result = applyDeterministicFindings(validation(), findings, newsItem);
    expect(result.blockingIssues).toBe(true);
    expect(result.approvalRecommendation).not.toBe("approve");
  });

  it("caps brand suitability and factual grounding on a banned marketing phrase", () => {
    const findings = runDeterministicChecks({
      newsItem,
      insight,
      content: content({
        caption: "Harga spesial, dijamin untung! Sumber: Kompas https://example.com/a",
      }),
      articleText: newsItem.description,
      freshnessWindowDays: 7,
      now: new Date("2026-12-02T00:00:00.000Z"),
    });

    expect(findings.bannedPhrases).toContain("dijamin untung");
    expect(findings.missingAttribution).toBe(false);

    const result = applyDeterministicFindings(validation(), findings, newsItem);
    expect(result.checks.brandSuitability.score).toBeLessThanOrEqual(50);
    expect(result.checks.factualGrounding.score).toBeLessThanOrEqual(70);
    expect(result.approvalRecommendation).not.toBe("approve");
  });

  it("keeps the missing-attribution cap at 55", () => {
    const result = applyDeterministicFindings(
      validation(),
      { ...noFindings, missingAttribution: true },
      newsItem,
    );
    expect(result.checks.factualGrounding.score).toBe(55);
  });
});

describe("bug 4: a response with no checks object aborted the run", () => {
  it("synthesises all eight checks instead of failing the schema", () => {
    const parsed = parseShape({
      overallScore: 80,
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "needs-revision",
      blockingIssues: true,
    });

    for (const key of VALIDATION_CHECK_KEYS) {
      expect(parsed.checks[key].score).toBe(0);
      expect(parsed.checks[key].note).toBe("Not assessed by the validator");
    }
  });

  it("accepts the scores alias for the checks object", () => {
    const parsed = parseShape({
      overallScore: 80,
      scores: { factualGrounding: 90 },
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "needs-revision",
      blockingIssues: true,
    });

    expect(parsed.checks.factualGrounding.score).toBe(90);
    expect(parsed.checks.readability.score).toBe(0);
  });
});

describe("bug 5: out-of-range scores clamped up to a perfect pass", () => {
  it("zeroes an out-of-range score instead of clamping it to 100", () => {
    const allOutOfRange = Object.fromEntries(
      VALIDATION_CHECK_KEYS.map((key) => [key, { score: 500, note: "test" }]),
    );

    const parsed = parseShape({
      overallScore: 999,
      checks: allOutOfRange,
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "approve",
      blockingIssues: false,
    });

    expect(parsed.overallScore).toBe(0);
    for (const key of VALIDATION_CHECK_KEYS) {
      expect(parsed.checks[key].score).toBe(0);
      expect(parsed.checks[key].note).toBe("Validator returned an out-of-range score");
    }

    const reconciled = reconcileValidation(parsed);
    expect(reconciled.blockingIssues).toBe(true);
    expect(reconciled.approvalRecommendation).toBe("reject");
  });

  it("still accepts an in-range score", () => {
    const parsed = parseShape({
      overallScore: 85,
      checks: { factualGrounding: 85 },
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "approve",
      blockingIssues: false,
    });

    expect(parsed.overallScore).toBe(85);
    expect(parsed.checks.factualGrounding.score).toBe(85);
  });
});

describe("bug 6: a missing blockingIssues flag blocked silently", () => {
  it("blocks and explains that the flag was omitted", () => {
    const parsed = parseShape({
      overallScore: 90,
      checks: { factualGrounding: 90 },
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "approve",
    });

    expect(parsed.blockingIssues).toBe(true);
    expect(parsed.warnings.some((warning) => /blockingIssues/i.test(warning))).toBe(true);
  });
});

describe("bug 7: an over-length note discarded the whole validation", () => {
  it("truncates a 2000-character note instead of failing the schema", () => {
    const longNote = "Analisis mendalam tentang suku bunga KPR dan dampaknya. ".repeat(40);
    expect(longNote.length).toBeGreaterThan(2000);

    const parsed = parseShape({
      overallScore: 85,
      checks: { factualGrounding: { score: 85, note: longNote } },
      warnings: [],
      unsupportedClaims: [],
      suggestedCorrections: [],
      approvalRecommendation: "approve",
      blockingIssues: false,
    });

    const note = parsed.checks.factualGrounding.note;
    expect(note.length).toBeLessThanOrEqual(600);
    expect(note.endsWith("…")).toBe(true);
    expect(longNote.startsWith(note.slice(0, -1))).toBe(true);
  });

  it("truncates list entries and caps the list length instead of failing", () => {
    const longEntry = "Catatan validator yang sangat panjang. ".repeat(40);
    const parsed = parseShape({
      overallScore: 85,
      checks: { factualGrounding: 85 },
      warnings: Array.from({ length: 30 }, () => longEntry),
      unsupportedClaims: [longEntry],
      suggestedCorrections: [],
      approvalRecommendation: "approve",
      blockingIssues: false,
    });

    expect(parsed.warnings).toHaveLength(20);
    for (const entry of [...parsed.warnings, ...parsed.unsupportedClaims]) {
      expect(entry.length).toBeLessThanOrEqual(600);
      expect(entry.endsWith("…")).toBe(true);
    }
  });
});
