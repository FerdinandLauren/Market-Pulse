import { NextResponse } from "next/server";
import { z } from "zod";
import { createSource, listSources } from "@/lib/repo";
import { NEWS_CREDIBILITY_LEVELS } from "@/lib/types";
import { parseFeed, FeedParseError } from "@/lib/news/parse";
import { apiError, guard, parseBody } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return guard(async () => NextResponse.json({ items: listSources() }));
}

const CreateSchema = z
  .object({
    publisher: z.string().min(1).max(120),
    feedUrl: z.string().url().max(500),
    credibility: z.enum(NEWS_CREDIBILITY_LEVELS),
  })
  .strict();

/**
 * A source is verified before it is saved: the server fetches the feed once and confirms
 * it parses into at least one item. That is why the UI can promise a saved source works.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return guard(async () => {
    const parsed = await parseBody(request, CreateSchema);
    if (!parsed.ok) return parsed.response;

    const { publisher, feedUrl, credibility } = parsed.data;

    if (!/^https?:\/\//i.test(feedUrl)) {
      return apiError("INVALID_REQUEST", "The feed URL must start with http:// or https://");
    }

    const existing = listSources().find((source) => source.feedUrl === feedUrl);
    if (existing) {
      return apiError("CONFLICT", "This feed is already configured");
    }

    // Verify the feed is real and parseable before persisting it.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let itemCount = 0;

    try {
      const response = await fetch(feedUrl, {
        headers: {
          "User-Agent": "MarketPulseBot/1.0 (+feed validation)",
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        },
        signal: controller.signal,
        redirect: "follow",
      });

      if (!response.ok) {
        return apiError(
          "INVALID_REQUEST",
          `The feed responded with HTTP ${response.status}. Check the URL and try again.`,
        );
      }

      const body = await response.text();
      const items = parseFeed(body);
      itemCount = items.length;

      if (itemCount === 0) {
        return apiError(
          "INVALID_REQUEST",
          "The URL returned a feed but it contains no items. It may be a category page or an empty feed.",
        );
      }
    } catch (error) {
      const message =
        error instanceof FeedParseError
          ? error.message
          : error instanceof Error && error.name === "AbortError"
            ? "The feed request timed out"
            : error instanceof Error
              ? error.message
              : "Could not reach the feed";
      return apiError("INVALID_REQUEST", `Feed validation failed: ${message}`);
    } finally {
      clearTimeout(timer);
    }

    const source = createSource({ publisher, feedUrl, credibility });
    return NextResponse.json({ ok: true, source, verifiedItemCount: itemCount }, { status: 201 });
  });
}
