import { describe, expect, it } from "vitest";
import {
  canonicalUrl,
  dedupeBatch,
  dedupeHash,
  DUPLICATE_TITLE_THRESHOLD,
  normaliseTitle,
  titleSimilarity,
} from "@/lib/news/dedupe";

describe("canonicalUrl", () => {
  it("strips tracking parameters", () => {
    expect(
      canonicalUrl("https://www.detik.com/properti/berita/d-123/judul?utm_source=x&utm_medium=y"),
    ).toBe("https://detik.com/properti/berita/d-123/judul");
  });

  it("removes the fragment and a trailing slash", () => {
    expect(canonicalUrl("https://example.com/a/b/#section")).toBe("https://example.com/a/b");
  });

  it("keeps meaningful query parameters", () => {
    expect(canonicalUrl("https://example.com/search?q=rumah&utm_source=fb")).toBe(
      "https://example.com/search?q=rumah",
    );
  });

  it("normalises the www prefix and host case", () => {
    expect(canonicalUrl("https://WWW.Example.COM/Path")).toBe("https://example.com/Path");
  });

  it("returns the input unchanged when it is not a URL", () => {
    expect(canonicalUrl("not a url")).toBe("not a url");
  });
});

describe("dedupeHash", () => {
  it("produces the same hash for the same article with different tracking", () => {
    const a = dedupeHash("https://detik.com/x?a=1&utm_source=newsletter", "Judul Artikel");
    const b = dedupeHash("https://www.detik.com/x?a=1", "Judul Artikel");
    expect(a).toBe(b);
  });

  it("differs when the title differs", () => {
    const a = dedupeHash("https://detik.com/x", "Judul Satu");
    const b = dedupeHash("https://detik.com/x", "Judul Dua");
    expect(a).not.toBe(b);
  });

  it("is stable across calls", () => {
    expect(dedupeHash("https://a.com/x", "T")).toBe(dedupeHash("https://a.com/x", "T"));
  });
});

describe("titleSimilarity", () => {
  it("scores identical titles as 1", () => {
    expect(titleSimilarity("Harga Rumah Naik di Jakarta", "Harga Rumah Naik di Jakarta")).toBe(1);
  });

  it("scores unrelated titles near 0", () => {
    expect(titleSimilarity("Harga Rumah Naik", "Timnas Menang Melawan Vietnam")).toBeLessThan(0.2);
  });

  it("ignores stopwords and punctuation", () => {
    const score = titleSimilarity(
      "KPR Subsidi untuk Rumah Pertama",
      "KPR Subsidi dan Rumah Pertama!",
    );
    expect(score).toBeGreaterThanOrEqual(DUPLICATE_TITLE_THRESHOLD);
  });
});

describe("dedupeBatch", () => {
  const base = {
    retrievedAt: "",
    description: "",
    category: "kpr-financing" as const,
    relevanceScore: 50,
    accessibilityStatus: "full" as const,
    facts: [],
    isRelevant: true,
  };

  it("collapses the same URL seen twice", () => {
    const items = [
      { ...base, id: "a", title: "Judul", url: "https://x.com/1", dedupeHash: dedupeHash("https://x.com/1", "Judul"), credibility: "major-publisher" },
      { ...base, id: "b", title: "Judul", url: "https://x.com/1?utm_source=a", dedupeHash: dedupeHash("https://x.com/1?utm_source=a", "Judul"), credibility: "major-publisher" },
    ];
    const result = dedupeBatch(items);
    expect(result.kept).toHaveLength(1);
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].reason).toBe("same-url");
  });

  it("keeps the more credible copy of the same story", () => {
    const title = "Pemerintah Tambah Kuota Rumah Subsidi";
    const items = [
      { ...base, id: "agg", title, url: "https://news.google.com/x", dedupeHash: dedupeHash("https://news.google.com/x", title), credibility: "aggregator-discovered" },
      { ...base, id: "orig", title, url: "https://detik.com/x", dedupeHash: dedupeHash("https://detik.com/x", title), credibility: "major-publisher" },
    ];
    const result = dedupeBatch(items);
    expect(result.kept).toHaveLength(1);
    expect(result.kept[0].id).toBe("orig");
    expect(result.duplicates[0].reason).toBe("same-story");
  });

  it("keeps genuinely different stories from the same publisher", () => {
    const items = [
      { ...base, id: "a", title: "Harga Rumah Naik di Jakarta", url: "https://x.com/1", dedupeHash: dedupeHash("https://x.com/1", "Harga Rumah Naik di Jakarta"), credibility: "major-publisher" },
      { ...base, id: "b", title: "BI Tahan Suku Bunga Acuan", url: "https://x.com/2", dedupeHash: dedupeHash("https://x.com/2", "BI Tahan Suku Bunga Acuan"), credibility: "major-publisher" },
    ];
    expect(dedupeBatch(items).kept).toHaveLength(2);
  });

  it("handles an empty batch", () => {
    expect(dedupeBatch([])).toEqual({ kept: [], duplicates: [] });
  });
});

describe("normaliseTitle", () => {
  it("lowercases and strips punctuation", () => {
    expect(normaliseTitle("Harga Rumah, Naik! (2026)")).toBe("harga rumah naik 2026");
  });
});
