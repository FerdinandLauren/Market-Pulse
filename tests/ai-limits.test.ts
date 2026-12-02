/**
 * Over-length field handling in the two AI normalisers.
 *
 * A live generation once failed after 104 s because one validation note exceeded its
 * schema maximum, and the whole run was discarded. These tests lock down the same class
 * of defect in `normaliseInsightShape` and `coerceContent`: an over-long field must be
 * truncated, not turned into a hard error, and a payload already within limits must come
 * through untouched.
 */
import { describe, expect, it } from "vitest";
import {
  GeneratedContentBodySchema,
  InsightAnalysisSchema,
  LIMITS,
  type GeneratedContentBody,
  type NewsItem,
} from "@/lib/types";
import { normaliseInsightShape, truncateToLimit } from "@/lib/ai/analyze";
import { coerceContent } from "@/lib/ai/generate";

/** A repeatable, word-separated body of text of roughly the requested length. */
function longText(length: number): string {
  const words = "bunga kpr subsidi rumah pertama pembeli cicilan tenor bank developer harga";
  let text = "";
  while (text.length < length) text += `${words} `;
  return text.slice(0, length);
}

function newsItem(): NewsItem {
  return {
    id: "news-1",
    title: "Bunga KPR turun untuk pembeli rumah pertama",
    publisher: "Kompas",
    url: "https://www.kompas.com/properti/bunga-kpr-turun",
    publishedAt: "2026-12-01T08:00:00.000Z",
    retrievedAt: "2026-12-02T08:00:00.000Z",
    description: "Ringkasan singkat berita.",
    category: "kpr-financing",
    credibility: "major-publisher",
    relevanceScore: 80,
    accessibilityStatus: "full",
    facts: ["Bunga KPR turun 0,5 persen"],
    isRelevant: true,
    dedupeHash: "hash-1",
  };
}

/** A complete, valid generation payload that is within every schema limit. */
function contentPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    contentTitle: "Bunga KPR Turun",
    angle: "Apa arti penurunan bunga KPR bagi pembeli pertama",
    audienceInsight: "Pembeli rumah pertama usia 23-30 tahun",
    hook: "Bunga KPR turun, tapi apakah cicilanmu ikut turun?",
    caption: "Penurunan bunga KPR tidak otomatis menurunkan cicilanmu.",
    carousel: [
      { index: 1, heading: "Bunga turun", body: "Bank menurunkan bunga KPR." },
      { index: 2, heading: "Cek cicilan", body: "Cicilan tergantung tenor dan bunga." },
      { index: 3, heading: "Siapkan DP", body: "DP yang lebih besar menekan cicilan." },
      { index: 4, heading: "Bandingkan bank", body: "Bandingkan bunga antar bank." },
      { index: 5, heading: "Hitung ulang", body: "Hitung ulang anggaran bulananmu." },
    ],
    cta: "Simpan posting ini sebelum ke bank.",
    hashtags: ["kpr", "properti", "rumahpertama"],
    ...overrides,
  };
}

function insightPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    mainDevelopment: "Bank menurunkan bunga KPR sebesar 0,5 persen.",
    verifiedFacts: ["Bunga KPR turun 0,5 persen"],
    audienceImplications: ["Cicilan bulanan bisa lebih ringan"],
    practicalQuestions: ["Apakah cicilan saya ikut turun?"],
    contentOpportunity: "Jelaskan mekanisme bunga KPR ke pembeli pertama.",
    recommendedAngle: "Fokus pada dampak nyata ke cicilan bulanan.",
    limitations: ["Tidak semua bank menurunkan bunga."],
    ...overrides,
  };
}

describe("truncateToLimit", () => {
  it("returns text within the limit unchanged", () => {
    expect(truncateToLimit("pendek", 100)).toBe("pendek");
  });

  it("never exceeds the limit and marks the cut with an ellipsis", () => {
    const cut = truncateToLimit(longText(900), 600);
    expect(cut.length).toBeLessThanOrEqual(600);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("cuts on a word boundary rather than mid-word", () => {
    const cut = truncateToLimit("satu dua tiga empat lima", 12);
    expect(cut).toBe("satu dua…");
  });
});

describe("normaliseInsightShape length handling", () => {
  it("truncates an over-length mainDevelopment to <= 2000 chars", () => {
    const normalised = normaliseInsightShape(
      insightPayload({ mainDevelopment: longText(2500) }),
    ) as Record<string, unknown>;

    const mainDevelopment = normalised.mainDevelopment as string;
    expect(mainDevelopment.length).toBeLessThanOrEqual(2000);
    expect(mainDevelopment.endsWith("…")).toBe(true);
    expect(InsightAnalysisSchema.safeParse(normalised).success).toBe(true);
  });

  it("truncates a 900-char verifiedFacts entry to <= 600 chars", () => {
    const normalised = normaliseInsightShape(
      insightPayload({ verifiedFacts: [longText(900), "Fakta pendek"] }),
    ) as Record<string, unknown>;

    const facts = normalised.verifiedFacts as string[];
    expect(facts).toHaveLength(2);
    expect(facts[0].length).toBeLessThanOrEqual(600);
    expect(facts[0].endsWith("…")).toBe(true);
    expect(facts[1]).toBe("Fakta pendek");
    expect(InsightAnalysisSchema.safeParse(normalised).success).toBe(true);
  });

  it("slices 15 audienceImplications down to the schema maximum of 8", () => {
    const fifteen = Array.from({ length: 15 }, (_, index) => `Implikasi ${index + 1}`);
    const normalised = normaliseInsightShape(
      insightPayload({ audienceImplications: fifteen }),
    ) as Record<string, unknown>;

    const implications = normalised.audienceImplications as string[];
    expect(implications).toHaveLength(8);
    expect(implications[0]).toBe("Implikasi 1");
    expect(InsightAnalysisSchema.safeParse(normalised).success).toBe(true);
  });

  it("truncates contentOpportunity, recommendedAngle, practicalQuestions and limitations", () => {
    const normalised = normaliseInsightShape(
      insightPayload({
        contentOpportunity: longText(1800),
        recommendedAngle: longText(1200),
        practicalQuestions: [longText(500)],
        limitations: [longText(800)],
      }),
    ) as Record<string, unknown>;

    expect((normalised.contentOpportunity as string).length).toBeLessThanOrEqual(1500);
    expect((normalised.recommendedAngle as string).length).toBeLessThanOrEqual(1000);
    expect((normalised.practicalQuestions as string[])[0].length).toBeLessThanOrEqual(400);
    expect((normalised.limitations as string[])[0].length).toBeLessThanOrEqual(600);
    expect(InsightAnalysisSchema.safeParse(normalised).success).toBe(true);
  });

  it("leaves a within-limits analysis unchanged", () => {
    const payload = insightPayload();
    expect(normaliseInsightShape(payload)).toEqual(payload);
  });

  it("would fail the schema without the truncation (negative control)", () => {
    // The fix is load-bearing: the same over-length payload is rejected before
    // `normaliseInsightShape` gets to cut it down.
    const overLength = insightPayload({ mainDevelopment: longText(2500) });
    expect(InsightAnalysisSchema.safeParse(overLength).success).toBe(false);
    expect(InsightAnalysisSchema.safeParse(normaliseInsightShape(overLength)).success).toBe(true);
  });
});

describe("coerceContent length handling", () => {
  it("truncates a 5000-char caption to <= 2200 chars", () => {
    const content = coerceContent(contentPayload({ caption: longText(5000) }), newsItem());
    expect(content.caption.length).toBeLessThanOrEqual(LIMITS.captionMax);
    expect(content.caption.endsWith("…")).toBe(true);
  });

  it("truncates a 400-char slide heading to <= 120 chars", () => {
    const payload = contentPayload();
    const carousel = payload.carousel as Array<Record<string, unknown>>;
    carousel[0] = { ...carousel[0], heading: longText(400) };

    const content = coerceContent(payload, newsItem());
    expect(content.carousel[0].heading.length).toBeLessThanOrEqual(LIMITS.slideHeadingMax);
    expect(content.carousel[0].heading.endsWith("…")).toBe(true);
  });

  it("slices 50 hashtags down to the platform maximum of 30", () => {
    const fifty = Array.from({ length: 50 }, (_, index) => `tag${index + 1}`);
    const content = coerceContent(contentPayload({ hashtags: fifty }), newsItem());
    expect(content.hashtags).toHaveLength(LIMITS.hashtagsMax);
  });

  it("truncates the remaining scalar fields and slide bodies", () => {
    const payload = contentPayload({
      contentTitle: longText(400),
      angle: longText(1400),
      audienceInsight: longText(2000),
      hook: longText(400),
      cta: longText(700),
    });
    const carousel = payload.carousel as Array<Record<string, unknown>>;
    carousel[1] = { ...carousel[1], body: longText(900) };

    const content = coerceContent(payload, newsItem());
    expect(content.contentTitle.length).toBeLessThanOrEqual(LIMITS.titleMax);
    expect(content.angle.length).toBeLessThanOrEqual(1000);
    expect(content.audienceInsight.length).toBeLessThanOrEqual(1500);
    expect(content.hook.length).toBeLessThanOrEqual(LIMITS.hookMax);
    expect(content.cta.length).toBeLessThanOrEqual(500);
    expect(content.carousel[1].body.length).toBeLessThanOrEqual(LIMITS.slideBodyMax);
  });

  it("leaves a within-limits payload unchanged", () => {
    const expected: GeneratedContentBody = {
      contentTitle: "Bunga KPR Turun",
      angle: "Apa arti penurunan bunga KPR bagi pembeli pertama",
      audienceInsight: "Pembeli rumah pertama usia 23-30 tahun",
      hook: "Bunga KPR turun, tapi apakah cicilanmu ikut turun?",
      caption: "Penurunan bunga KPR tidak otomatis menurunkan cicilanmu.",
      carousel: [
        { index: 1, heading: "Bunga turun", body: "Bank menurunkan bunga KPR." },
        { index: 2, heading: "Cek cicilan", body: "Cicilan tergantung tenor dan bunga." },
        { index: 3, heading: "Siapkan DP", body: "DP yang lebih besar menekan cicilan." },
        { index: 4, heading: "Bandingkan bank", body: "Bandingkan bunga antar bank." },
        { index: 5, heading: "Hitung ulang", body: "Hitung ulang anggaran bulananmu." },
      ],
      cta: "Simpan posting ini sebelum ke bank.",
      hashtags: ["kpr", "properti", "rumahpertama"],
      sources: [
        {
          publisher: "Kompas",
          url: "https://www.kompas.com/properti/bunga-kpr-turun",
          publishedAt: "2026-12-01T08:00:00.000Z",
        },
      ],
    };

    expect(coerceContent(contentPayload(), newsItem())).toEqual(expected);
  });

  it("still repairs the structural aliases it always did", () => {
    const payload = contentPayload();
    const carousel = payload.carousel as Array<Record<string, unknown>>;
    delete payload.carousel;
    // `slides` instead of `carousel`, `title`/`text` instead of `heading`/`body`, and no
    // index at all — the model's three most common departures from the contract.
    payload.slides = carousel.map((slide) => ({
      title: slide.heading,
      text: slide.body,
    }));
    payload.source = { publisher: "Palsu", url: "https://example.com", publishedAt: null };

    const content = coerceContent(payload, newsItem());
    expect(content.carousel).toHaveLength(5);
    expect(content.carousel.map((slide) => slide.index)).toEqual([1, 2, 3, 4, 5]);
    expect(content.carousel[0].heading).toBe("Bunga turun");
    expect(content.sources).toHaveLength(1);
    expect(content.sources[0].publisher).toBe("Kompas");
    expect(GeneratedContentBodySchema.safeParse(content).success).toBe(true);
  });
});
