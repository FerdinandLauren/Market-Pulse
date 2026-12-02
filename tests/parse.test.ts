import { describe, expect, it } from "vitest";
import { FeedParseError, looksLikeFeed, parseFeed, parseFeedDate } from "@/lib/news/parse";

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Test Feed</title>
    <item>
      <title><![CDATA[Harga Rumah Naik di Jakarta]]></title>
      <link>https://example.com/artikel-1</link>
      <description><![CDATA[<p>Harga rumah di Jakarta naik 5%.</p>]]></description>
      <pubDate>Mon, 01 Dec 2026 08:00:00 +0700</pubDate>
      <guid>https://example.com/artikel-1</guid>
    </item>
    <item>
      <title>BI Tahan Suku Bunga &amp; KPR</title>
      <link>https://example.com/artikel-2</link>
      <description>Bank Indonesia menahan suku bunga acuan.</description>
      <pubDate>Tue, 02 Dec 2026 09:30:00 +0700</pubDate>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <entry>
    <title>Rumah Subsidi Baru</title>
    <link href="https://example.com/atom-1" rel="alternate"/>
    <summary>Program rumah subsidi diperluas.</summary>
    <published>2026-11-30T10:00:00Z</published>
    <id>urn:1</id>
  </entry>
</feed>`;

const GOOGLE_NEWS = `<rss><channel><item>
  <title>Judul Berita Properti - Nama Media</title>
  <link>https://news.google.com/rss/articles/CBMi123</link>
  <pubDate>Wed, 02 Dec 2026 04:36:50 GMT</pubDate>
  <description>Ringkasan</description>
  <source url="https://example-publisher.com">Nama Media</source>
</item></channel></rss>`;

describe("looksLikeFeed", () => {
  it("accepts RSS, Atom and RDF", () => {
    expect(looksLikeFeed("<rss version='2.0'>")).toBe(true);
    expect(looksLikeFeed("<feed xmlns='...'>")).toBe(true);
    expect(looksLikeFeed("<rdf:RDF>")).toBe(true);
  });

  it("rejects an HTML error page", () => {
    expect(looksLikeFeed("<!DOCTYPE html><html><body>404</body></html>")).toBe(false);
  });
});

describe("parseFeed", () => {
  it("parses RSS items with CDATA and entities", () => {
    const items = parseFeed(RSS);
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe("Harga Rumah Naik di Jakarta");
    expect(items[0].link).toBe("https://example.com/artikel-1");
    expect(items[0].description).toBe("Harga rumah di Jakarta naik 5%.");
    expect(items[1].title).toBe("BI Tahan Suku Bunga & KPR");
  });

  it("parses Atom entries with href links", () => {
    const items = parseFeed(ATOM);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Rumah Subsidi Baru");
    expect(items[0].link).toBe("https://example.com/atom-1");
  });

  it("extracts the original publisher from an aggregator feed", () => {
    const items = parseFeed(GOOGLE_NEWS);
    expect(items[0].sourceName).toBe("Nama Media");
    expect(items[0].sourceUrl).toBe("https://example-publisher.com");
  });

  it("throws on a body that is not a feed", () => {
    expect(() => parseFeed("<html><body>Error</body></html>")).toThrow(FeedParseError);
  });

  it("throws on an empty body", () => {
    expect(() => parseFeed("")).toThrow(FeedParseError);
  });

  it("returns an empty array for a valid but empty feed", () => {
    expect(parseFeed("<rss><channel></channel></rss>")).toEqual([]);
  });
});

describe("parseFeedDate", () => {
  it("parses RFC 822 dates", () => {
    expect(parseFeedDate("Mon, 01 Dec 2026 08:00:00 +0700")).toBe("2026-12-01T01:00:00.000Z");
  });

  it("parses ISO 8601 dates", () => {
    expect(parseFeedDate("2026-11-30T10:00:00Z")).toBe("2026-11-30T10:00:00.000Z");
  });

  it("returns null for a missing date instead of inventing one", () => {
    expect(parseFeedDate(null)).toBeNull();
    expect(parseFeedDate("")).toBeNull();
    expect(parseFeedDate("not a date")).toBeNull();
  });

  it("rejects implausible dates", () => {
    expect(parseFeedDate("Mon, 01 Dec 1900 08:00:00 GMT")).toBeNull();
  });
});
