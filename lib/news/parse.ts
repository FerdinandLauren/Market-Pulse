/**
 * Minimal RSS 2.0 / Atom 1.0 parser.
 *
 * Deliberately dependency-free and defensive: feeds in the wild are malformed, served
 * with the wrong content type, or return an HTML error page with a 200 status. Every
 * entry point here returns data or throws a typed error — it never returns a half-parsed
 * object that a caller might mistake for real articles.
 */

export interface RawFeedItem {
  title: string;
  link: string;
  description: string;
  pubDate: string | null;
  /** Original publisher when the feed names one (aggregators do). */
  sourceName: string | null;
  sourceUrl: string | null;
  guid: string | null;
}

export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedParseError";
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  rsquo: "\u2019",
  lsquo: "\u2018",
  ldquo: "\u201C",
  rdquo: "\u201D",
  hellip: "…",
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const named = ENTITIES[entity.toLowerCase()];
    return named ?? match;
  });
}

function stripCdata(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function stripMarkup(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanText(value: string): string {
  return stripMarkup(decodeEntities(stripCdata(value))).trim();
}

/** Extract the inner text of the first matching tag, tolerating attributes and CDATA. */
function tagText(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = xml.match(re);
  return match ? match[1] : "";
}

function tagAttr(xml: string, tag: string, attr: string): string | null {
  const re = new RegExp(`<${tag}\\s[^>]*${attr}\\s*=\\s*["']([^"']*)["'][^>]*>`, "i");
  const match = xml.match(re);
  return match ? match[1] : null;
}

export function looksLikeFeed(body: string): boolean {
  const head = body.slice(0, 2000).toLowerCase();
  return head.includes("<rss") || head.includes("<feed") || head.includes("<rdf:rdf");
}

/**
 * Parse a feed body into raw items.
 * @throws FeedParseError when the body is not a feed at all.
 */
export function parseFeed(body: string): RawFeedItem[] {
  if (!body || !body.trim()) throw new FeedParseError("Feed body was empty");
  if (!looksLikeFeed(body)) {
    throw new FeedParseError("Response was not an RSS or Atom feed");
  }

  const chunks = body.split(/<item(?:\s[^>]*)?>/i).slice(1);
  const entries = chunks.length ? chunks : body.split(/<entry(?:\s[^>]*)?>/i).slice(1);

  const items: RawFeedItem[] = [];

  for (const chunk of entries) {
    const title = cleanText(tagText(chunk, "title"));

    // RSS <link>text</link>; Atom <link href="..."/> with rel="alternate".
    let link = cleanText(tagText(chunk, "link"));
    if (!link) {
      const href = tagAttr(chunk, "link", "href");
      if (href) link = href.trim();
    }

    const description = cleanText(
      tagText(chunk, "description") || tagText(chunk, "summary") || tagText(chunk, "content"),
    );

    const pubRaw =
      cleanText(tagText(chunk, "pubDate")) ||
      cleanText(tagText(chunk, "published")) ||
      cleanText(tagText(chunk, "updated")) ||
      cleanText(tagText(chunk, "dc:date"));

    const guid = cleanText(tagText(chunk, "guid")) || cleanText(tagText(chunk, "id")) || null;

    // Aggregators (Google News) name the original publisher in <source>.
    const sourceName = cleanText(tagText(chunk, "source")) || null;
    const sourceUrl = tagAttr(chunk, "source", "url");

    if (!title) continue;

    items.push({
      title,
      link,
      description,
      pubDate: pubRaw || null,
      sourceName,
      sourceUrl,
      guid,
    });
  }

  return items;
}

/**
 * Parse a feed date into an ISO string, or null.
 * Handles RFC 822 (RSS) and ISO 8601 (Atom). Returns null rather than inventing a date —
 * a fabricated timestamp would defeat the freshness filter.
 */
export function parseFeedDate(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;

  // Reject obviously bogus dates (pre-1995 or more than a year ahead) — a feed bug
  // should not make an old article look fresh.
  const year = new Date(ms).getUTCFullYear();
  const now = Date.now();
  if (year < 1995) return null;
  if (ms > now + 365 * 24 * 60 * 60 * 1000) return null;

  return new Date(ms).toISOString();
}
