import { describe, expect, it } from "vitest";
import {
  deriveApprovalRecommendation,
  deriveBlockingIssues,
  formatHashtags,
  normaliseHashtags,
  parseMp02Body,
  reconcileValidation,
  toGeneratedContent,
  VALIDATION_GATES,
  type ContentValidation,
  type ValidationChecks,
} from "@/lib/types";

function checks(factualGrounding: number, others = 90): ValidationChecks {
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
    checks: checks(90),
    warnings: [],
    unsupportedClaims: [],
    suggestedCorrections: [],
    approvalRecommendation: "approve",
    blockingIssues: false,
    ...overrides,
  };
}

describe("normaliseHashtags", () => {
  it("strips leading hashes", () => {
    expect(normaliseHashtags(["#properti", "##rumah"])).toEqual(["properti", "rumah"]);
  });

  it("removes duplicates case-insensitively", () => {
    expect(normaliseHashtags(["KPR", "kpr", "Rumah"])).toEqual(["KPR", "Rumah"]);
  });

  it("drops empty entries", () => {
    expect(normaliseHashtags(["", "  ", "#", "properti"])).toEqual(["properti"]);
  });

  it("caps the list at the platform maximum", () => {
    const many = Array.from({ length: 50 }, (_, index) => `tag${index}`);
    expect(normaliseHashtags(many)).toHaveLength(30);
  });
});

describe("formatHashtags", () => {
  it("renders tags with hashes", () => {
    expect(formatHashtags(["properti", "kpr"])).toBe("#properti #kpr");
  });
});

describe("toGeneratedContent", () => {
  it("normalises hashtags and stamps the inputs", () => {
    const result = toGeneratedContent(
      {
        contentTitle: "Judul",
        angle: "Angle",
        audienceInsight: "Insight",
        hook: "Hook",
        caption: "Caption",
        carousel: [{ index: 1, heading: "H", body: "B" }],
        cta: "CTA",
        hashtags: ["#properti", "properti", "kpr"],
        sources: [{ publisher: "P", url: "https://example.com", publishedAt: null }],
      },
      { objective: "education", format: "carousel", tone: "conversational" },
    );

    expect(result.hashtags).toEqual(["properti", "kpr"]);
    expect(result.inputs.objective).toBe("education");
  });
});

describe("validation gates", () => {
  it("blocks when unsupported claims exist", () => {
    expect(deriveBlockingIssues(checks(95), ["claim"])).toBe(true);
  });

  it("blocks when factual grounding is below the threshold", () => {
    expect(
      deriveBlockingIssues(checks(VALIDATION_GATES.factualGroundingBlockBelow - 1), []),
    ).toBe(true);
  });

  it("does not block a clean validation", () => {
    expect(deriveBlockingIssues(checks(90), [])).toBe(false);
  });

  it("recommends approve only when everything clears", () => {
    expect(
      deriveApprovalRecommendation({
        checks: checks(90),
        unsupportedClaims: [],
        blockingIssues: false,
        overallScore: 90,
      }),
    ).toBe("approve");
  });

  it("recommends reject when blocked", () => {
    expect(
      deriveApprovalRecommendation({
        checks: checks(30),
        unsupportedClaims: ["x"],
        blockingIssues: true,
        overallScore: 40,
      }),
    ).toBe("reject");
  });

  it("recommends needs-revision for a mediocre but unblocked post", () => {
    expect(
      deriveApprovalRecommendation({
        checks: checks(70),
        unsupportedClaims: [],
        blockingIssues: false,
        overallScore: 70,
      }),
    ).toBe("needs-revision");
  });
});

describe("reconcileValidation", () => {
  it("overrides a model that approves its own unsupported claims", () => {
    const model = validation({
      unsupportedClaims: ["bunga KPR turun jadi 4,5%"],
      approvalRecommendation: "approve",
      blockingIssues: false,
    });

    const reconciled = reconcileValidation(model);

    expect(reconciled.blockingIssues).toBe(true);
    expect(reconciled.approvalRecommendation).not.toBe("approve");
  });

  it("keeps a stricter model verdict rather than loosening it", () => {
    const model = validation({ approvalRecommendation: "reject", overallScore: 90 });
    expect(reconcileValidation(model).approvalRecommendation).toBe("reject");
  });

  it("leaves a clean, honest approval alone", () => {
    const reconciled = reconcileValidation(validation());
    expect(reconciled.approvalRecommendation).toBe("approve");
    expect(reconciled.blockingIssues).toBe(false);
  });
});

describe("parseMp02Body", () => {
  const validSuccess = {
    ok: true,
    requestId: "req-1",
    executionId: "42",
    generatedAt: "2026-12-02T10:00:00.000Z",
    newsItems: [
      {
        id: "n1",
        title: "Harga Rumah Naik",
        publisher: "Test",
        url: "https://example.com/1",
        publishedAt: "2026-12-01T00:00:00.000Z",
        retrievedAt: "2026-12-02T00:00:00.000Z",
        description: "Deskripsi",
        category: "property-prices-affordability",
        credibility: "major-publisher",
        relevanceScore: 80,
        accessibilityStatus: "full",
        facts: [],
        isRelevant: true,
        dedupeHash: "abcdefgh12345678",
      },
    ],
    selectedNewsItemId: "n1",
    insight: null,
    content: null,
    validation: null,
  };

  it("accepts a valid success envelope", () => {
    const result = parseMp02Body(JSON.stringify(validSuccess));
    expect(result.success).toBe(true);
  });

  it("rejects an HTML error page", () => {
    const result = parseMp02Body("<html>502 Bad Gateway</html>");
    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.issues[0].message).toMatch(/not valid JSON/i);
  });

  it("rejects a success envelope with an unknown extra key", () => {
    const result = parseMp02Body(JSON.stringify({ ...validSuccess, extra: true }));
    expect(result.success).toBe(false);
  });

  it("rejects a selectedNewsItemId that is not in newsItems", () => {
    const result = parseMp02Body(
      JSON.stringify({ ...validSuccess, selectedNewsItemId: "missing" }),
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.issues.some((issue) => issue.path.includes("selectedNewsItemId"))).toBe(true);
  });

  it("surfaces a structured error envelope", () => {
    const result = parseMp02Body(
      JSON.stringify({
        ok: false,
        requestId: "req-1",
        executionId: null,
        error: { code: "LLM_FAILED", stage: "generate", message: "Model returned nothing" },
      }),
    );

    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.data?.error.code).toBe("LLM_FAILED");
  });

  it("rejects a success envelope missing required keys", () => {
    const { executionId: _removed, ...withoutExecution } = validSuccess;
    const result = parseMp02Body(JSON.stringify(withoutExecution));
    expect(result.success).toBe(false);
  });
});
