/**
 * Deduplication.
 *
 * Two distinct problems, solved separately:
 *
 * 1. **Same article seen twice** — the same URL re-fetched on the next run, or the same
 *    URL with tracking parameters. Solved by a canonical-URL hash.
 *
 * 2. **Same story from different publishers** — an aggregator and the original, or two
 *    outlets syndicating one wire story. Solved by title similarity, because the URLs
 *    differ and no reliable shared id exists.
 *
 * The second is deliberately conservative: it only merges when the titles are genuinely
 * the same story, because wrongly merging two different articles silently loses news.
 */
import { createHash } from "node:crypto";

/** Tracking parameters that never change which article a URL points to. */
const TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "fbclid",
  "oc",
  "hl",
  "gl",
  "ceid",
  "ref",
  "source",
];

/** Canonicalise a URL: drop tracking, fragments, and trailing slashes. */
export function canonicalUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    for (const param of TRACKING_PARAMS) url.searchParams.delete(param);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");

    let pathname = url.pathname.replace(/\/+$/, "");
    if (!pathname) pathname = "/";

    const query = url.searchParams.toString();
    return `${url.protocol}//${url.hostname}${pathname}${query ? `?${query}` : ""}`;
  } catch {
    return rawUrl.trim();
  }
}

/** Normalise a title for comparison: lowercase, strip punctuation, collapse whitespace. */
export function normaliseTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Stable dedupe key. URL is the primary identity; the title is folded in so that two
 * different articles sharing a generic URL (rare, but seen on some portals) do not collide.
 */
export function dedupeHash(url: string, title: string): string {
  return createHash("sha256")
    .update(`${canonicalUrl(url)}::${normaliseTitle(title)}`)
    .digest("hex")
    .slice(0, 40);
}

/** Token-set similarity (Jaccard) over meaningful words. */
export function titleSimilarity(a: string, b: string): number {
  const stop = new Set([
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "at", "by",
    "dan", "yang", "di", "ke", "dari", "untuk", "dengan", "pada", "ini", "itu", "akan",
    "ada", "juga", "bisa", "tidak", "dalam", "sebagai", "atau",
  ]);

  const tokenise = (text: string) =>
    new Set(
      normaliseTitle(text)
        .split(" ")
        .filter((word) => word.length > 2 && !stop.has(word)),
    );

  const setA = tokenise(a);
  const setB = tokenise(b);
  if (!setA.size || !setB.size) return 0;

  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;

  return intersection / (setA.size + setB.size - intersection);
}

export const DUPLICATE_TITLE_THRESHOLD = 0.82;

export interface DedupeCandidate {
  title: string;
  url: string;
  dedupeHash: string;
  credibility: string;
}

export interface DedupeResult<T extends DedupeCandidate> {
  kept: T[];
  duplicates: Array<{ dropped: T; reason: "same-url" | "same-story"; keptAs: string }>;
}

/**
 * Remove duplicates from a batch.
 *
 * When the same story appears twice, keep the more credible copy — an official or major
 * publisher beats an aggregator, because the aggregator's URL is usually opaque.
 */
export function dedupeBatch<T extends DedupeCandidate>(items: readonly T[]): DedupeResult<T> {
  const credibilityRank: Record<string, number> = {
    official: 3,
    "major-publisher": 2,
    "aggregator-discovered": 1,
  };

  const kept: T[] = [];
  const duplicates: DedupeResult<T>["duplicates"] = [];
  const byHash = new Map<string, T>();

  // First pass: exact hash collisions, keeping the most credible.
  for (const item of items) {
    const existing = byHash.get(item.dedupeHash);
    if (!existing) {
      byHash.set(item.dedupeHash, item);
      continue;
    }

    const existingRank = credibilityRank[existing.credibility] ?? 0;
    const newRank = credibilityRank[item.credibility] ?? 0;

    if (newRank > existingRank) {
      byHash.set(item.dedupeHash, item);
      duplicates.push({ dropped: existing, reason: "same-url", keptAs: item.url });
    } else {
      duplicates.push({ dropped: item, reason: "same-url", keptAs: existing.url });
    }
  }

  // Second pass: near-identical titles across different URLs.
  for (const item of byHash.values()) {
    const clash = kept.find(
      (existing) => titleSimilarity(existing.title, item.title) >= DUPLICATE_TITLE_THRESHOLD,
    );

    if (!clash) {
      kept.push(item);
      continue;
    }

    const clashRank = credibilityRank[clash.credibility] ?? 0;
    const itemRank = credibilityRank[item.credibility] ?? 0;

    if (itemRank > clashRank) {
      const index = kept.indexOf(clash);
      kept[index] = item;
      duplicates.push({ dropped: clash, reason: "same-story", keptAs: item.url });
    } else {
      duplicates.push({ dropped: item, reason: "same-story", keptAs: clash.url });
    }
  }

  return { kept, duplicates };
}
