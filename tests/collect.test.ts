import { describe, expect, it } from "vitest";
import { collectNews } from "@/lib/news/collect";

const FEED = (items: string) => `<rss><channel>${items}</channel></rss>`;

const item = (title: string, link: string, date: string | null, desc = "") => `
  <item>
    <title>${title}</title>
    <link>${link}</link>
    <description>${desc}</description>
    ${date ? `<pubDate>${date}</pubDate>` : ""}
  </item>`;

/** A fetch stub that answers per-URL so each test controls its own feeds. */
function stubFetch(routes: Record<string, string | { status: number }>) {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes[url];
    if (route === undefined) return new Response("not found", { status: 404 });
    if (typeof route !== "string") return new Response("error", { status: route.status });
    return new Response(route, { status: 200, headers: { "Content-Type": "application/rss+xml" } });
  }) as typeof fetch;
}

const SOURCE = {
  publisher: "Test Publisher",
  feedUrl: "https://example.com/rss",
  credibility: "major-publisher" as const,
};

const NOW = new Date("2026-12-02T12:00:00Z");

describe("collectNews", () => {
  it("keeps recent relevant property news", async () => {
    const body = FEED(
      item(
        "Harga Rumah di Jakarta Naik, Daya Beli Jadi Sorotan",
        "https://example.com/1",
        "Mon, 01 Dec 2026 08:00:00 +0700",
        "Kenaikan harga properti memengaruhi daya beli pembeli rumah pertama.",
      ),
    );

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: body }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toContain("Harga Rumah");
    expect(result.reports[0].status).toBe("ok");
  });

  it("drops articles older than the freshness window", async () => {
    const body = FEED(
      item(
        "Harga Rumah Naik di Jakarta",
        "https://example.com/old",
        "Mon, 01 Jan 2026 08:00:00 +0700",
        "Berita lama tentang harga properti.",
      ),
    );

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: body }),
      now: NOW,
    });

    expect(result.items).toHaveLength(0);
    expect(result.stats.fetched).toBe(1);
  });

  it("drops articles with no property signal", async () => {
    const body = FEED(
      item(
        "Harga Cabai Merah Naik Jelang Akhir Tahun",
        "https://example.com/chili",
        "Mon, 01 Dec 2026 08:00:00 +0700",
        "Cuaca buruk membuat pasokan cabai berkurang.",
      ),
    );

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: body }),
      now: NOW,
    });

    expect(result.items).toHaveLength(0);
  });

  it("reports a failing source without failing the run", async () => {
    const good = FEED(
      item(
        "KPR Subsidi Diperluas untuk Pembeli Rumah Pertama",
        "https://example.com/2",
        "Mon, 01 Dec 2026 08:00:00 +0700",
        "Program KPR subsidi menurunkan uang muka.",
      ),
    );

    const result = await collectNews({
      sources: [
        SOURCE,
        { publisher: "Broken", feedUrl: "https://broken.example/rss", credibility: "major-publisher" },
      ],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({
        [SOURCE.feedUrl]: good,
        "https://broken.example/rss": { status: 500 },
      }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    const broken = result.reports.find((report) => report.publisher === "Broken");
    expect(broken?.status).toBe("error");
    expect(broken?.error).toContain("500");
  });

  it("reports a source that returns HTML instead of a feed", async () => {
    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: "<html><body>Blocked</body></html>" }),
      now: NOW,
    });

    expect(result.items).toHaveLength(0);
    expect(result.reports[0].status).toBe("error");
    expect(result.reports[0].error).toMatch(/not an RSS or Atom feed/i);
  });

  it("keeps an undated article but does not invent a date", async () => {
    const body = FEED(
      item(
        "Harga Properti Naik Menurut Survei",
        "https://example.com/nodate",
        null,
        "Survei harga properti terbaru.",
      ),
    );

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: body }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].publishedAt).toBeNull();
    expect(result.items[0].retrievedAt).toBe(NOW.toISOString());
  });

  it("marks aggregator items metadata-only and preserves the original publisher", async () => {
    const aggregatorFeed = `<rss><channel><item>
      <title>Rumah Subsidi Baru Diluncurkan</title>
      <link>https://news.google.com/rss/articles/abc</link>
      <pubDate>Mon, 01 Dec 2026 08:00:00 GMT</pubDate>
      <description>Program rumah subsidi.</description>
      <source url="https://aslipublisher.com">Asli Publisher</source>
    </item></channel></rss>`;

    const result = await collectNews({
      sources: [
        {
          publisher: "Google News",
          feedUrl: "https://news.google.com/rss",
          credibility: "aggregator-discovered",
        },
      ],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ "https://news.google.com/rss": aggregatorFeed }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].publisher).toBe("Asli Publisher");
    expect(result.items[0].credibility).toBe("aggregator-discovered");
    expect(result.items[0].accessibilityStatus).toBe("metadata-only");
  });

  it("deduplicates the same story from two feeds", async () => {
    const title = "Pemerintah Tambah Kuota Rumah Subsidi";
    const feedA = FEED(item(title, "https://a.com/1", "Mon, 01 Dec 2026 08:00:00 GMT", "Program rumah subsidi diperluas."));
    const feedB = FEED(item(title, "https://b.com/1", "Mon, 01 Dec 2026 08:00:00 GMT", "Program rumah subsidi diperluas."));

    const result = await collectNews({
      sources: [
        { publisher: "A", feedUrl: "https://a.com/rss", credibility: "major-publisher" },
        { publisher: "B", feedUrl: "https://b.com/rss", credibility: "major-publisher" },
      ],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ "https://a.com/rss": feedA, "https://b.com/rss": feedB }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    expect(result.stats.duplicatesRemoved).toBe(1);
  });

  it("ranks higher relevance first", async () => {
    const body = FEED(
      item(
        "KPR Subsidi untuk Pembeli Rumah Pertama",
        "https://example.com/high",
        "Mon, 01 Dec 2026 08:00:00 GMT",
        "Uang muka KPR subsidi lebih ringan bagi generasi muda.",
      ) +
        item(
          "Pasar Properti Komersial Melambat",
          "https://example.com/low",
          "Tue, 02 Dec 2026 08:00:00 GMT",
          "Properti komersial mencatat perlambatan permintaan.",
        ),
    );

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: body }),
      now: NOW,
    });

    expect(result.items.length).toBeGreaterThan(1);
    expect(result.items[0].relevanceScore).toBeGreaterThanOrEqual(
      result.items[result.items.length - 1].relevanceScore,
    );
  });

  it("respects maxItems", async () => {
    const distinctTitles = [
      "Harga Rumah Naik di Jakarta Selatan",
      "KPR Subsidi Diperluas Tahun Depan",
      "BI Tahan Suku Bunga Acuan Bulan Ini",
      "Apartemen Compact Makin Diminati",
      "Program Perumahan Rakyat Baru Diluncurkan",
      "Daya Beli Konsumen Properti Melemah",
      "Developer Fokus Bangun Rumah Tapak",
      "Pajak Properti Disesuaikan Pemerintah",
      "Cicilan KPR Tenor Panjang Jadi Tren",
      "Investasi Tanah di Pinggiran Kota",
    ];

    const items = distinctTitles
      .map((title, index) =>
        item(
          title,
          `https://example.com/${index}`,
          "Mon, 01 Dec 2026 08:00:00 GMT",
          "Berita properti dan perumahan terbaru untuk pembeli rumah pertama.",
        ),
      )
      .join("");

    const result = await collectNews({
      sources: [SOURCE],
      freshnessWindowDays: 30,
      maxItems: 3,
      fetchImpl: stubFetch({ [SOURCE.feedUrl]: FEED(items) }),
      now: NOW,
    });

    expect(result.items).toHaveLength(3);
  });

  it("reports a per-source kept count, not a running total", async () => {
    // Two feeds, different item counts. The bug this guards against reported the
    // cumulative array length, so the first feed's count leaked into the second's.
    const feedA = FEED(
      item(
        "Harga Rumah Naik di Jakarta Selatan",
        "https://a.com/1",
        "Mon, 01 Dec 2026 08:00:00 GMT",
        "Harga properti naik di Jakarta selatan.",
      ) +
        item(
          "KPR Subsidi Diperluas untuk Pembeli Pertama",
          "https://a.com/2",
          "Mon, 01 Dec 2026 08:00:00 GMT",
          "Program KPR subsidi menurunkan uang muka.",
        ),
    );
    const feedB = FEED(
      item(
        "Apartemen Compact Makin Diminati Anak Muda",
        "https://b.com/1",
        "Mon, 01 Dec 2026 08:00:00 GMT",
        "Pengembang membangun unit hunian compact.",
      ),
    );

    const result = await collectNews({
      sources: [
        { publisher: "A", feedUrl: "https://a.com/rss", credibility: "major-publisher" },
        { publisher: "B", feedUrl: "https://b.com/rss", credibility: "major-publisher" },
      ],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ "https://a.com/rss": feedA, "https://b.com/rss": feedB }),
      now: NOW,
    });

    const a = result.reports.find((report) => report.publisher === "A");
    const b = result.reports.find((report) => report.publisher === "B");
    expect(a?.keptCount).toBe(2);
    expect(b?.keptCount).toBe(1);
    expect(a?.keptCount).not.toBe(b?.keptCount);
  });

  it("counts a source's items even when its articles live on a different host", async () => {
    // Feed on rss.example.com, articles on example.com. Host-matching reported 0 here.
    const body = FEED(
      item(
        "Harga Properti Naik Menurut Survei Terbaru",
        "https://example.com/artikel-1",
        "Mon, 01 Dec 2026 08:00:00 GMT",
        "Survei harga properti menunjukkan kenaikan.",
      ),
    );

    const result = await collectNews({
      sources: [
        {
          publisher: "Cross-host",
          feedUrl: "https://rss.example.com/feed",
          credibility: "major-publisher",
        },
      ],
      freshnessWindowDays: 30,
      fetchImpl: stubFetch({ "https://rss.example.com/feed": body }),
      now: NOW,
    });

    expect(result.items).toHaveLength(1);
    expect(result.reports[0].keptCount).toBe(1);
  });
});
