/**
 * Regression tests for the approval integrity defect:
 *
 *   approved content could be edited into fabricated claims and stayed `approved`,
 *   with the approval gate never re-evaluated.
 *
 * The repo module opens a SQLite connection the first time it is touched, so the throwaway
 * database path has to be installed BEFORE the module is imported. That is why `@/lib/repo`
 * is pulled in with a dynamic `await import()` inside `beforeAll` rather than a static import.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evaluateApprovalGate } from "@/lib/approval-gate";
import { toMarketInsight } from "@/lib/types";
import type {
  ContentValidation,
  GeneratedContentBody,
  MarketInsight,
  NewsItem,
  ValidationChecks,
} from "@/lib/types";
import type { EditableContentField } from "@/lib/repo";

const DB_DIR = mkdtempSync(path.join(tmpdir(), "marketpulse-review-gate-"));
const DB_PATH = path.join(DB_DIR, "gate.db");

let repo: typeof import("@/lib/repo");
let dbModule: typeof import("@/lib/db");

const NEWS_ITEM: NewsItem = {
  id: "news-gate-1",
  title: "Bunga KPR Turun, Daya Beli Membaik",
  publisher: "Test Publisher",
  url: "https://example.com/kpr",
  publishedAt: "2026-12-01T08:00:00.000Z",
  retrievedAt: "2026-12-02T08:00:00.000Z",
  description: "Bank menurunkan bunga KPR untuk pembeli rumah pertama.",
  category: "kpr-financing",
  credibility: "major-publisher",
  relevanceScore: 90,
  accessibilityStatus: "full",
  facts: ["Bunga KPR turun"],
  isRelevant: true,
  dedupeHash: "dedupe-gate-1",
};

const INSIGHT: MarketInsight = toMarketInsight({
  mainDevelopment: "Bank menurunkan bunga KPR.",
  verifiedFacts: ["Bunga KPR turun"],
  audienceImplications: ["Cicilan bulanan lebih ringan"],
  practicalQuestions: ["Apakah saya memenuhi syarat?"],
  contentOpportunity: "Edukasi tentang simulasi cicilan",
  recommendedAngle: "Bandingkan cicilan sebelum dan sesudah",
  limitations: ["Belum ada rincian tenor"],
});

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
    overallScore: 95,
    checks: checks(),
    warnings: [],
    unsupportedClaims: [],
    suggestedCorrections: [],
    approvalRecommendation: "approve",
    blockingIssues: false,
    ...overrides,
  };
}

function body(caption = "Bunga KPR turun membuat cicilan lebih ringan."): GeneratedContentBody {
  return {
    contentTitle: "Bunga KPR Turun",
    angle: "Edukasi pembeli rumah pertama",
    audienceInsight: "Pembeli rumah pertama yang peka pada cicilan",
    hook: "Cicilan bisa lebih ringan",
    caption,
    carousel: Array.from({ length: 5 }, (_, index) => ({
      index: index + 1,
      heading: `Poin ${index + 1}`,
      body: "Bunga KPR turun.",
    })),
    cta: "Simpan postingan ini",
    hashtags: ["properti", "kpr"],
    sources: [
      {
        publisher: "Test Publisher",
        url: "https://example.com/kpr",
        publishedAt: "2026-12-01T08:00:00.000Z",
      },
    ],
  };
}

/** Persist one piece of content and return its id. */
function seedContent(validationToStore: ContentValidation | null): string {
  return repo.saveGeneratedContent({
    newsItemId: NEWS_ITEM.id,
    runId: null,
    inputs: { objective: "education", format: "carousel", tone: "conversational" },
    body: body(),
    insight: INSIGHT,
    validation: validationToStore,
    llmModel: "test-model",
  });
}

beforeAll(async () => {
  process.env.MARKETPULSE_DB_PATH = DB_PATH;
  // The connection is cached on globalThis; make sure a connection opened by any earlier
  // module in this worker cannot be reused against the throwaway file.
  delete (globalThis as { __marketpulseDb?: unknown }).__marketpulseDb;

  dbModule = await import("@/lib/db");
  repo = await import("@/lib/repo");

  repo.upsertNewsItems([NEWS_ITEM]);
});

afterAll(() => {
  dbModule.getDb().close();
  delete (globalThis as { __marketpulseDb?: unknown }).__marketpulseDb;
  delete process.env.MARKETPULSE_DB_PATH;

  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${DB_PATH}${suffix}`, { force: true });
  }
  rmSync(DB_DIR, { recursive: true, force: true });
});

describe("editing content invalidates approval", () => {
  it("moves an approved piece back to needs-review when its caption changes", () => {
    const id = seedContent(validation());
    expect(repo.getContentDetail(id)?.status).toBe("draft");
    expect(repo.latestAiValidation(id)?.overallScore).toBe(95);

    const review = repo.recordHumanReview({ contentId: id, decision: "approved", note: null });
    expect(review?.status).toBe("approved");
    expect(repo.getContentDetail(id)?.status).toBe("approved");

    // A human review row now post-dates the validation, so that validation no longer
    // speaks for the content even before the edit.
    expect(repo.latestAiValidation(id)).toBeNull();

    const changed = repo.updateContentFields(id, {
      caption: "BUNGA KPR TURUN JADI 3%! Dijamin untung!",
    });
    expect(changed).toBe(true);
    expect(repo.getContentDetail(id)?.status).toBe("needs-review");
    expect(repo.latestAiValidation(id)).toBeNull();
  });

  it("moves an approved piece back to needs-review for every factual body field", () => {
    const edits: ReadonlyArray<readonly [EditableContentField, unknown]> = [
      ["contentTitle", "Judul yang diubah"],
      ["hook", "Hook yang diubah"],
      ["caption", "Caption yang diubah"],
      ["cta", "CTA yang diubah"],
      ["angle", "Angle yang diubah"],
      ["audienceInsight", "Insight yang diubah"],
      ["carousel", [{ index: 1, heading: "Diubah", body: "Klaim baru." }]],
    ];

    for (const [field, value] of edits) {
      const id = seedContent(validation());
      repo.recordHumanReview({ contentId: id, decision: "approved", note: null });
      expect(repo.getContentDetail(id)?.status).toBe("approved");

      expect(repo.updateContentFields(id, { [field]: value })).toBe(true);
      expect(repo.getContentDetail(id)?.status, `field ${field}`).toBe("needs-review");
    }
  });

  it("leaves status and validation alone when only hashtags change", () => {
    const id = seedContent(validation());
    expect(repo.latestAiValidation(id)?.overallScore).toBe(95);

    expect(repo.updateContentFields(id, { hashtags: ["rumah", "investasi"] })).toBe(true);
    expect(repo.getContentDetail(id)?.status).toBe("draft");
    expect(repo.latestAiValidation(id)?.overallScore).toBe(95);

    repo.recordHumanReview({ contentId: id, decision: "approved", note: null });
    expect(repo.getContentDetail(id)?.status).toBe("approved");

    // Re-tagging is not a factual change, so an approval must survive it.
    expect(repo.updateContentFields(id, { hashtags: ["kpr", "properti", "rumah"] })).toBe(true);
    expect(repo.getContentDetail(id)?.status).toBe("approved");
  });
});

describe("evaluateApprovalGate", () => {
  it("refuses content that has never been validated", () => {
    const gate = evaluateApprovalGate(null);

    expect(gate.allowed).toBe(false);
    expect(gate.code).toBe("BLOCKED_BY_VALIDATION");
    expect(gate.message).toContain("never been validated");
  });

  it("refuses content with blocking factual issues", () => {
    const gate = evaluateApprovalGate(
      validation({
        blockingIssues: true,
        unsupportedClaims: ["Klaim palsu satu", "Klaim palsu dua"],
        approvalRecommendation: "needs-revision",
      }),
    );

    expect(gate.allowed).toBe(false);
    expect(gate.code).toBe("BLOCKED_BY_VALIDATION");
    expect(gate.message).toContain("Unsupported claims: 2");
  });

  it("refuses content the validator recommended rejecting, even without blocking issues", () => {
    const gate = evaluateApprovalGate(
      validation({ overallScore: 40, approvalRecommendation: "reject", blockingIssues: false }),
    );

    expect(gate.allowed).toBe(false);
    expect(gate.code).toBe("BLOCKED_BY_VALIDATION");
    expect(gate.message).toContain("recommended rejecting");
    expect(gate.message).toContain("40");
  });

  it("allows clean, validated content", () => {
    expect(evaluateApprovalGate(validation())).toEqual({ allowed: true });
  });
});
