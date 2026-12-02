/**
 * News collection: fetch feeds -> parse -> normalise -> filter -> dedupe -> rank.
 *
 * This module is pure with respect to the network: `fetchAllSources` takes an injectable
 * fetch implementation so tests can run against fixtures without touching the internet.
 */
import type { AccessibilityStatus, NewsCredibility, NewsItem } from "@/lib/types";
import { parseFeed, parseFeedDate, FeedParseError } from "./parse";
import { categorise, MIN_RELEVANCE } from "./categorize";
import { canonicalUrl, dedupeBatch, dedupeHash } from "./dedupe";

export interface NewsSourceConfig {
  publisher: string;
  feedUrl: string;
  credibility: NewsCredibility;
}

export interface CollectOptions {
  sources: readonly NewsSourceConfig[];
  /** Freshness window in days. Items older than this are dropped. */
  freshnessWindowDays: number;
  /** Minimum relevance to keep. Defaults to MIN_RELEVANCE. */
  minRelevanceScore?: number;
  /** Hard cap on items returned after ranking. */
  maxItems?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Injectable for tests; defaults to now. */
  now?: Date;
  timeoutMs?: number;
}

export interface SourceReport {
  publisher: string;
  feedUrl: string;
  status: "ok" | "error" | "empty";
  itemCount: number;
  keptCount: number;
  error: string | null;
}

export interface CollectResult {
  items: NewsItem[];
  reports: SourceReport[];
  /** Counts for the dashboard: collected vs discarded, and why. */
  stats: {
    fetched: number;
    afterDateFilter: number;
    afterRelevanceFilter: number;
    afterDedupe: number;
    duplicatesRemoved: number;
  };
}

const DEFAULT_TIMEOUT_MS = 20_000;
const USER_AGENT =
  "MarketPulseBot/1.0 (+portfolio project; property news aggregation; contact via repository)";

/**
 * Derive the original publisher for an item.
 *
 * For a normal feed the publisher is the feed's own publisher. For an aggregator feed
 * that names the origin (Google News emits `<source url="...">`), the ORIGINAL publisher
 * is preserved and the aggregator is never presented as the author.
 */
function resolvePublisher(
  source: NewsSourceConfig,
  rawSourceName: string | null,
): { publisher: string; credibility: NewsCredibility } {
  if (source.credibility === "aggregator-discovered" && rawSourceName) {
    return { publisher: rawSourceName, credibility: "aggregator-discovered" };
  }
  return { publisher: source.publisher, credibility: source.credibility };
}

/**
 * How much of the article we actually hold.
 *
 * We never fetch article bodies — only the feed's title, link and description. So an item
 * can be `metadata-only` at best, and claiming `full` because the description happened to
 * be long was a lie that let the model assert things about a body it never saw. An earlier
 * version did exactly that, and the validator kept catching the model overreaching as a
 * result.
 *
 * `full` is reserved for the day a body-fetching stage exists. Nothing returns it today.
 */
function accessibilityFor(
  _credibility: NewsCredibility,
  description: string,
): AccessibilityStatus {
  return description.trim() ? "metadata-only" : "inaccessible";
}

async function fetchFeed(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
      signal: controller.signal,
      redirect: "follow",
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Collect, normalise, filter, dedupe and rank news from all configured sources.
 * Never throws for a single bad feed — the failure is reported per source instead.
 */
export async function collectNews(options: CollectOptions): Promise<CollectResult> {
  const {
    sources,
    freshnessWindowDays,
    minRelevanceScore = MIN_RELEVANCE,
    maxItems = 50,
    fetchImpl = fetch,
    now = new Date(),
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const nowMs = now.getTime();
  const cutoffMs = nowMs - freshnessWindowDays * 24 * 60 * 60 * 1000;
  const retrievedAt = now.toISOString();

  const reports: SourceReport[] = [];
  const normalised: NewsItem[] = [];
  /** Which item ids each feed contributed, so per-source counts survive ranking. */
  const keptIdsBySource = new Map<string, Set<string>>();

  // Fetch every source concurrently; one failure must not sink the run.
  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      const body = await fetchFeed(source.feedUrl, fetchImpl, timeoutMs);
      const raw = parseFeed(body);
      return { source, raw };
    }),
  );

  let fetched = 0;

  for (let index = 0; index < settled.length; index += 1) {
    const source = sources[index];
    const outcome = settled[index];
    const report: SourceReport = {
      publisher: source.publisher,
      feedUrl: source.feedUrl,
      status: "error",
      itemCount: 0,
      keptCount: 0,
      error: null,
    };

    if (outcome.status === "rejected") {
      const reason = outcome.reason;
      report.error =
        reason instanceof FeedParseError
          ? reason.message
          : reason instanceof Error
            ? reason.name === "AbortError"
              ? "Timed out"
              : reason.message
            : "Unknown error";
      reports.push(report);
      continue;
    }

    const { raw } = outcome.value;
    report.itemCount = raw.length;
    fetched += raw.length;

    if (raw.length === 0) {
      report.status = "empty";
      reports.push(report);
      continue;
    }

    let keptThisSource = 0;

    for (const entry of raw) {
      if (!entry.title) continue;

      const publishedAt = parseFeedDate(entry.pubDate);

      // Date filter. An item with no parseable date is kept but must be judged on
      // retrieval time, and is marked so the UI can show the ambiguity.
      const effectiveMs = publishedAt ? Date.parse(publishedAt) : nowMs;
      if (effectiveMs < cutoffMs) continue;

      const { category, relevanceScore, isRelevant } = categorise({
        title: entry.title,
        description: entry.description,
      });

      if (!isRelevant || relevanceScore < minRelevanceScore) continue;

      const link = entry.link || entry.guid || "";
      if (!link || !/^https?:\/\//i.test(link)) continue;

      const { publisher, credibility } = resolvePublisher(source, entry.sourceName);

      const itemId = dedupeHash(link, entry.title);

      // Aggregator URLs are redirects; keep the aggregator URL as the verifiable link but
      // record the original publisher name, never claiming the aggregator wrote it.
      normalised.push({
        id: itemId,
        title: entry.title.slice(0, 300),
        publisher: publisher.slice(0, 120),
        url: link,
        publishedAt,
        retrievedAt,
        description: entry.description.slice(0, 4000),
        category,
        credibility,
        relevanceScore,
        accessibilityStatus: accessibilityFor(credibility, entry.description),
        // Facts are extracted by the AI stage from the article text. Nothing is asserted
        // here beyond what the feed metadata itself contains.
        facts: [],
        isRelevant: true,
        dedupeHash: itemId,
      });

      keptThisSource += 1;

      const ids = keptIdsBySource.get(source.feedUrl) ?? new Set<string>();
      ids.add(itemId);
      keptIdsBySource.set(source.feedUrl, ids);
    }

    report.status = "ok";
    // Count only the items this source contributed. Using `normalised.length` here
    // reported a running total across all sources, which is not what a per-source
    // report means.
    report.keptCount = keptThisSource;
    reports.push(report);
  }

  const afterDateFilter = normalised.length;

  const { kept, duplicates } = dedupeBatch(normalised);
  const afterDedupe = kept.length;

  // Rank: relevance first, then freshness. A 3-day-old highly relevant article should
  // beat a 30-day-old one with the same score.
  const ranked = kept
    .sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
      const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0;
      const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0;
      return bTime - aTime;
    })
    .slice(0, maxItems);

  // Per-source kept counts after ranking, keyed by item identity rather than by URL host.
  // Host matching silently reported 0 whenever a feed's items lived on a different host
  // than the feed itself (common: rss.publisher.com serving publisher.com articles).
  const sourceIdByItemId = new Map<string, string>();
  for (const [sourceId, itemIds] of keptIdsBySource) {
    for (const itemId of itemIds) sourceIdByItemId.set(itemId, sourceId);
  }
  const rankedBySource = new Map<string, number>();
  for (const item of ranked) {
    const sourceId = sourceIdByItemId.get(item.id);
    if (!sourceId) continue;
    rankedBySource.set(sourceId, (rankedBySource.get(sourceId) ?? 0) + 1);
  }
  for (const report of reports) {
    report.keptCount = rankedBySource.get(report.feedUrl) ?? 0;
  }

  return {
    items: ranked,
    reports,
    stats: {
      fetched,
      afterDateFilter,
      afterRelevanceFilter: afterDateFilter,
      afterDedupe,
      duplicatesRemoved: duplicates.length,
    },
  };
}

/** Convenience wrapper for a single item, used by the studio when the user pins an article. */
export function toCanonicalUrl(url: string): string {
  return canonicalUrl(url);
}
