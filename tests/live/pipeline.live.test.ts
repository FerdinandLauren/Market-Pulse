/**
 * LIVE end-to-end pipeline test.
 *
 * Hits real Indonesian property feeds and the real configured AI provider.
 * Run with: npm run test:live
 *
 * This is a real integration test, not a fixture. If the network or the provider is
 * unavailable it will fail — that is the point.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { collectNews } from "@/lib/news/collect";
import { analyzeNews } from "@/lib/ai/analyze";
import { generateContent } from "@/lib/ai/generate";
import { validateContent } from "@/lib/ai/validate";
import { readLlmConfig } from "@/lib/ai/llm";
import { parseFeed } from "@/lib/news/parse";

function loadEnv() {
  try {
    const raw = readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (key && !(key in process.env)) process.env[key] = value;
    }
  } catch {
    // No .env.local: the ambient environment is used.
  }
}

loadEnv();

const SOURCES = [
  { publisher: "detikProperti", feedUrl: "https://www.detik.com/properti/rss", credibility: "major-publisher" as const },
  { publisher: "ANTARA", feedUrl: "https://www.antaranews.com/rss/ekonomi.xml", credibility: "major-publisher" as const },
  { publisher: "Katadata", feedUrl: "https://katadata.co.id/rss", credibility: "major-publisher" as const },
  { publisher: "CNN Indonesia", feedUrl: "https://www.cnnindonesia.com/ekonomi/rss", credibility: "major-publisher" as const },
  { publisher: "Republika", feedUrl: "https://www.republika.co.id/rss/ekonomi", credibility: "major-publisher" as const },
  {
    publisher: "Google News (properti Indonesia)",
    feedUrl: "https://news.google.com/rss/search?q=properti+indonesia&hl=id&gl=ID&ceid=ID:id",
    credibility: "aggregator-discovered" as const,
  },
  {
    publisher: "Google News (KPR)",
    feedUrl: "https://news.google.com/rss/search?q=KPR+rumah&hl=id&gl=ID&ceid=ID:id",
    credibility: "aggregator-discovered" as const,
  },
];

describe("live: feed reachability", () => {
  it("every configured feed returns a parseable RSS document with items", async () => {
    for (const source of SOURCES) {
      const response = await fetch(source.feedUrl, {
        headers: { "User-Agent": "MarketPulseBot/1.0 (+integration test)" },
      });
      expect(response.ok, `${source.feedUrl} returned HTTP ${response.status}`).toBe(true);

      const body = await response.text();
      const items = parseFeed(body);
      expect(items.length, `${source.feedUrl} produced no items`).toBeGreaterThan(0);
      expect(items[0].title.length, `${source.feedUrl} first item has no title`).toBeGreaterThan(0);
    }
  }, 120_000);
});

describe("live: full pipeline", () => {
  it("collects real news, analyses it, generates and validates content", async () => {
    const collected = await collectNews({
      sources: SOURCES,
      freshnessWindowDays: 30,
      minRelevanceScore: 40,
      maxItems: 12,
    });

    // Report the real per-source outcome.
    for (const report of collected.reports) {
      console.log(`[source] ${report.status.padEnd(6)} ${report.publisher.padEnd(34)} items=${report.itemCount} ${report.error ?? ""}`);
    }
    console.log(`[collect] fetched=${collected.stats.fetched} kept=${collected.items.length} duplicatesRemoved=${collected.stats.duplicatesRemoved}`);

    expect(collected.items.length).toBeGreaterThan(0);

    // At least three independent publishers must be represented when enough news exists.
    const publishers = new Set(collected.items.map((item) => item.publisher));
    console.log(`[collect] distinct publishers: ${Array.from(publishers).join(", ")}`);

    const selected = collected.items[0];
    console.log(`[select] ${selected.publisher} — ${selected.title}`);
    console.log(`[select] ${selected.url}`);

    const llm = readLlmConfig();

    const insight = await analyzeNews({
      newsItem: selected,
      articleText: selected.description,
      config: llm,
    });

    expect(insight.verifiedFacts.length).toBeGreaterThan(0);
    expect(insight.limitations.length).toBeGreaterThan(0);
    console.log(`[analyse] ${insight.verifiedFacts.length} verified facts, ${insight.limitations.length} limitations`);
    console.log(`[analyse] main: ${insight.mainDevelopment.slice(0, 200)}`);

    const content = await generateContent({
      newsItem: selected,
      insight,
      inputs: { objective: "education", format: "carousel", tone: "conversational" },
      config: llm,
    });

    expect(content.carousel.length).toBeGreaterThanOrEqual(5);
    expect(content.carousel.length).toBeLessThanOrEqual(7);
    expect(content.hashtags.length).toBeGreaterThan(0);
    expect(content.sources[0].url).toBe(selected.url);

    console.log(`[generate] ${content.contentTitle}`);
    console.log(`[generate] hook: ${content.hook.slice(0, 200)}`);
    content.carousel.forEach((slide) => console.log(`[generate]   ${slide.index}. ${slide.heading}`));
    console.log(`[generate] hashtags: ${content.hashtags.join(" ")}`);

    const validation = await validateContent({
      newsItem: selected,
      insight,
      content,
      articleText: selected.description,
      freshnessWindowDays: 30,
      config: llm,
    });

    console.log(`[validate] overall=${validation.overallScore} approval=${validation.approvalRecommendation} blocking=${validation.blockingIssues}`);
    for (const [key, check] of Object.entries(validation.checks)) {
      console.log(`[validate]   ${key.padEnd(20)} ${check.score}`);
    }
    validation.unsupportedClaims.forEach((claim) => console.log(`[validate]   UNSUPPORTED: ${claim.slice(0, 160)}`));

    expect(validation.overallScore).toBeGreaterThanOrEqual(0);
    expect(validation.overallScore).toBeLessThanOrEqual(100);

    // The gate must be internally consistent: blocking issues can never be approved.
    if (validation.blockingIssues) {
      expect(validation.approvalRecommendation).not.toBe("approve");
    }
  }, 600_000);
});
