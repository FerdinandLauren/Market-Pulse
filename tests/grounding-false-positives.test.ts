import { describe, expect, it } from "vitest";
import {
  findUnsourcedNumbers,
  extractNumericClaims,
  type AttributionContext,
} from "@/lib/ai/validate";
import type { GeneratedContentBody } from "@/lib/types";

/**
 * These three classes of false positive were observed on a real generated post. Each made
 * a factually sound piece of content unapprovable, which is just as damaging as a missed
 * fabrication: it trains the reviewer to ignore the warnings.
 */

function content(overrides: Partial<GeneratedContentBody> = {}): GeneratedContentBody {
  return {
    contentTitle: "Test",
    angle: "Test angle",
    audienceInsight: "Test insight",
    hook: "Hook",
    caption: "Caption",
    carousel: [{ index: 1, heading: "Heading", body: "Body" }],
    cta: "CTA",
    hashtags: ["properti"],
    sources: [{ publisher: "detikProperti", url: "https://www.detik.com/a", publishedAt: null }],
    ...overrides,
  };
}

const ATTRIBUTION: AttributionContext = {
  publisher: "detikProperti",
  url: "https://www.detik.com/properti/berita/d-8771938/contoh",
};

describe("attribution lines are not claims", () => {
  it("ignores the publication date and article id inside a source line", () => {
    // Real failure: the caption ended with
    // "Sumber: detikProperti, 27 November 2026 — https://…d-8771938/…"
    // and the date, year and id were all reported as unsupported claims.
    const reported = findUnsourcedNumbers(
      content({
        caption:
          "Inti beritanya begini. Sumber: detikProperti, 27 November 2026 — https://www.detik.com/properti/berita/d-8771938/contoh",
      }),
      "Menteri PKP mendorong pengembang untuk tingkatkan kontribusi rumah subsidi.",
      ATTRIBUTION,
    );

    expect(reported).toEqual([]);
  });

  it("still reports a number that appears in a non-attribution sentence", () => {
    const reported = findUnsourcedNumbers(
      content({ caption: "Bunga KPR sekarang 3 persen. Sumber: detikProperti, 27 November 2026" }),
      "Menteri PKP mendorong pengembang untuk tingkatkan kontribusi rumah subsidi.",
      ATTRIBUTION,
    );

    expect(reported).toContain("3 persen");
  });
});

describe("number notation differences are not claims", () => {
  it("treats '350 ribu' as grounded by '350.000 unit'", () => {
    // Real failure: the feed wrote "350.000 unit", the post wrote "350 ribu",
    // and the thousands separator made them look different.
    const reported = findUnsourcedNumbers(
      content({ caption: "Kuota 350 ribu unit rumah subsidi belum terserap." }),
      "Kuota 100.000 unit belum terserap dari target 350.000 unit.",
    );

    expect(reported).not.toContain("350");
  });

  it("treats '350,000' as grounded by '350.000 unit'", () => {
    // Second real failure: the model used a comma separator where the feed used a dot.
    const reported = findUnsourcedNumbers(
      content({ caption: "Kuota 350,000 unit rumah subsidi belum terserap." }),
      "Kuota 100.000 unit belum terserap dari target 350.000 unit.",
    );

    expect(reported).not.toContain("350,000");
  });

  it("treats '100 ribu' as grounded by '100.000 unit'", () => {
    const reported = findUnsourcedNumbers(
      content({ caption: "Ada 100 ribu unit yang belum terpakai." }),
      "Kuota 100.000 unit belum terserap dari target 350.000 unit.",
    );

    expect(reported).not.toContain("100");
  });
});

describe("dates and identifiers are not quantities", () => {
  it("does not treat a four-digit year as a claim", () => {
    expect(extractNumericClaims("Dipublikasikan 27 November 2026")).not.toContain("2026");
  });

  it("does not treat a long digit run as a claim", () => {
    expect(extractNumericClaims("Artikel d-8771938 terbit")).not.toContain("8771938");
  });

  it("still treats a four-digit figure with a unit as a claim", () => {
    expect(extractNumericClaims("Sekitar 2026 unit terjual")).toContain("2026 unit");
  });

  it("still treats a short id-like number as a claim", () => {
    expect(extractNumericClaims("Naik 3 persen")).toContain("3 persen");
  });
});
