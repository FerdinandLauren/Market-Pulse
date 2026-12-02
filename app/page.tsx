import Link from "next/link";
import { getDashboardData } from "@/lib/repo";
import {
  NEWS_CATEGORY_LABELS,
  CONTENT_OBJECTIVE_LABELS,
  type NewsCategory,
} from "@/lib/types";
import {
  EmptyState,
  Panel,
  Pill,
  Section,
  StatStrip,
  formatDate,
  relativeTime,
} from "@/components/ui";
import { CollectButton } from "@/components/collect-button";

export const dynamic = "force-dynamic";

const RUN_TONE = {
  success: "ok",
  error: "danger",
  timeout: "warn",
  running: "info",
} as const;

export default function DashboardPage() {
  const data = getDashboardData();
  const { totals, categoryDistribution, recentRuns, latestContent, sourceHealth } = data;

  const totalRelevant = categoryDistribution.reduce((sum, row) => sum + row.count, 0);
  const maxCategory = Math.max(1, ...categoryDistribution.map((row) => row.count));

  return (
    <div className="pb-16">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
              Dashboard
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              What the desk has collected, what it has produced, and what is waiting on a
              human.
            </p>
          </div>
          <CollectButton />
        </div>
      </header>

      <div className="px-6 md:px-10">
        <div className="pt-6">
          <StatStrip
            items={[
              {
                label: "Articles collected",
                value: totals.articlesCollected,
                note: `${totals.articlesRelevant} relevant`,
              },
              { label: "Content generated", value: totals.contentGenerated },
              {
                label: "Awaiting review",
                value: totals.awaitingReview,
                note: "draft or needs review",
              },
              { label: "Approved", value: totals.approved },
              {
                label: "Freshness window",
                value: `${data.freshnessWindowDays}d`,
                note: "configurable",
              },
            ]}
          />
        </div>

        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
          <Section
            title="News by category"
            hint={totalRelevant === 0 ? undefined : `${totalRelevant} relevant`}
          >
            {categoryDistribution.length === 0 ? (
              <EmptyState
                title="No relevant articles yet"
                body="Run a collection, or lower the relevance threshold in Settings if sources are returning items that get filtered out."
                action={
                  <Link
                    href="/news"
                    className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken"
                  >
                    Open news intelligence
                  </Link>
                }
              />
            ) : (
              <ul className="space-y-3.5">
                {categoryDistribution
                  .slice()
                  .sort((a, b) => b.count - a.count)
                  .map((row) => (
                    <li key={row.category}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm text-ink-soft">
                          {NEWS_CATEGORY_LABELS[row.category as NewsCategory]}
                        </span>
                        <span className="tnum text-sm font-medium text-ink">{row.count}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${(row.count / maxCategory) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
              </ul>
            )}
          </Section>

          <Section title="Recent workflow activity" hint={`latest ${recentRuns.length}`}>
            {recentRuns.length === 0 ? (
              <EmptyState
                title="No runs recorded"
                body="Every generation attempt writes a run row before it calls out, so this stays empty until you generate content."
                action={
                  <Link
                    href="/studio"
                    className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken"
                  >
                    Open content studio
                  </Link>
                }
              />
            ) : (
              <Panel className="overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line bg-surface-sunken/60 text-left">
                      <th className="px-4 py-2 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Workflow
                      </th>
                      <th className="px-4 py-2 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Trigger
                      </th>
                      <th className="px-4 py-2 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Status
                      </th>
                      <th className="px-4 py-2 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Items
                      </th>
                      <th className="px-4 py-2 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Started
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentRuns.map((run) => (
                      <tr key={run.id} className="border-b border-line last:border-0">
                        <td className="px-4 py-2.5 font-medium text-ink">{run.workflow}</td>
                        <td className="px-4 py-2.5 text-ink-muted">{run.trigger}</td>
                        <td className="px-4 py-2.5">
                          <Pill tone={RUN_TONE[run.status]}>{run.status}</Pill>
                          {run.errorMessage && (
                            <p className="mt-1 max-w-[16rem] truncate text-xs text-danger">
                              {run.errorMessage}
                            </p>
                          )}
                        </td>
                        <td className="tnum px-4 py-2.5 text-right text-ink-soft">
                          {run.newsItemCount}
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-muted">
                          {relativeTime(run.startedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
          </Section>
        </div>

        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <Section title="Latest content" hint={`${latestContent.length} shown`}>
            {latestContent.length === 0 ? (
              <EmptyState
                title="Nothing generated yet"
                body="Pick an article in the studio and generate a package. It will appear here with its editorial score."
              />
            ) : (
              <ul className="divide-y divide-line rounded-card border border-line bg-surface">
                {latestContent.map((item) => (
                  <li key={item.id} className="px-4 py-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          href={`/review?id=${item.id}`}
                          className="text-sm font-medium text-ink underline-offset-4 hover:underline"
                        >
                          {item.contentTitle}
                        </Link>
                        <p className="mt-1 truncate text-xs text-ink-muted">
                          {CONTENT_OBJECTIVE_LABELS[item.objective]} · {item.newsPublisher} ·{" "}
                          {formatDate(item.createdAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {item.overallScore !== null && (
                          <span className="tnum text-sm font-semibold text-ink">
                            {item.overallScore}
                          </span>
                        )}
                        <Pill
                          tone={
                            item.status === "approved"
                              ? "ok"
                              : item.status === "rejected"
                                ? "danger"
                                : item.blockingIssues
                                  ? "danger"
                                  : "neutral"
                          }
                        >
                          {item.status}
                        </Pill>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Source health" hint={`${sourceHealth.length} configured`}>
            {sourceHealth.length === 0 ? (
              <EmptyState
                title="No sources configured"
                body="Add a feed in Settings. Each one is fetched and parsed before it is saved, so a broken URL is rejected up front."
              />
            ) : (
              <Panel className="overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line bg-surface-sunken/60 text-left">
                      <th className="px-4 py-2 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Source
                      </th>
                      <th className="px-4 py-2 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Items
                      </th>
                      <th className="px-4 py-2 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                        Last
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sourceHealth.map((source) => (
                      <tr key={source.feedUrl} className="border-b border-line last:border-0">
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-ink">{source.publisher}</span>
                          {!source.isActive && (
                            <span className="ml-2 text-[11px] text-ink-faint">paused</span>
                          )}
                        </td>
                        <td className="tnum px-4 py-2.5 text-right text-ink-soft">
                          {source.itemCount}
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-muted">
                          {source.lastItemAt ? relativeTime(source.lastItemAt) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
