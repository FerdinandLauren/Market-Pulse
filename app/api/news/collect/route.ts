import { NextResponse } from "next/server";
import { collectNews } from "@/lib/news/collect";
import { getSettings, listSources, sourceIdByFeedUrl, upsertNewsItems } from "@/lib/repo";
import { guard } from "@/lib/api";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Collect news now.
 *
 * Runs the real pipeline against the configured feeds, persists what it found, and
 * returns the true per-source outcome. A feed that fails is reported, not hidden.
 */
export async function POST(): Promise<NextResponse> {
  return guard(async () => {
    const started = Date.now();
    const settings = getSettings();
    const sources = listSources(true).map((source) => ({
      publisher: source.publisher,
      feedUrl: source.feedUrl,
      credibility: source.credibility,
    }));

    if (sources.length === 0) {
      return NextResponse.json({
        ok: true,
        stats: {
          fetched: 0,
          afterDateFilter: 0,
          afterRelevanceFilter: 0,
          afterDedupe: 0,
          duplicatesRemoved: 0,
          inserted: 0,
          updated: 0,
        },
        reports: [],
        durationMs: Date.now() - started,
        note: "No active sources configured. Add a feed in Settings.",
      });
    }

    const collected = await collectNews({
      sources,
      freshnessWindowDays: settings.freshnessWindowDays,
      minRelevanceScore: settings.minRelevanceScore,
      maxItems: 200,
    });

    const { inserted, updated } = upsertNewsItems(
      collected.items,
      sourceIdByFeedUrl(),
    );

    return NextResponse.json({
      ok: true,
      stats: {
        ...collected.stats,
        inserted,
        updated,
      },
      reports: collected.reports.map((report) => ({
        publisher: report.publisher,
        feedUrl: report.feedUrl,
        status: report.status,
        itemCount: report.itemCount,
        error: report.error,
      })),
      durationMs: Date.now() - started,
    });
  });
}
