"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACCESSIBILITY_STATUS_LABELS,
  NEWS_CATEGORIES,
  NEWS_CATEGORY_LABELS,
  NEWS_CREDIBILITY_LABELS,
  type NewsCategory,
  type NewsItem,
} from "@/lib/types";
import {
  EmptyState,
  ErrorState,
  Panel,
  Pill,
  Skeleton,
  formatDate,
} from "@/components/ui";

interface ListResponse {
  items: NewsItem[];
  total: number;
}

const ACCESS_TONE = {
  full: "ok",
  "metadata-only": "warn",
  inaccessible: "danger",
} as const;

function relevanceTone(score: number) {
  if (score >= 70) return "ok" as const;
  if (score >= 50) return "warn" as const;
  return "neutral" as const;
}

export function NewsExplorer({
  initialItems,
  initialTotal,
}: {
  initialItems: NewsItem[];
  initialTotal: number;
}) {
  const [items, setItems] = useState<NewsItem[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<NewsCategory | "">("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstRender = useRef(true);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (category) params.set("category", category);

      try {
        const response = await fetch(`/api/news?${params.toString()}`, { signal });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(body?.error?.message ?? `Request failed with HTTP ${response.status}`);
        }
        const payload = (await response.json()) as ListResponse;
        setItems(payload.items);
        setTotal(payload.total);
      } catch (cause) {
        if (cause instanceof Error && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Could not load articles");
      } finally {
        setLoading(false);
      }
    },
    [query, category],
  );

  // Debounce text input; react immediately to a category change.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  const hasFilters = query.trim().length > 0 || category !== "";

  return (
    <div className="pb-16">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
          News intelligence
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Every article here passed a property-relevance filter and a duplicate check. Source
          and verification status are shown per item.
        </p>
      </header>

      <div className="px-6 md:px-10">
        <div className="flex flex-wrap items-end gap-3 py-6">
          <div className="min-w-0 flex-1">
            <label
              htmlFor="news-search"
              className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
            >
              Search
            </label>
            <input
              id="news-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Title, publisher, or description"
              className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
            />
          </div>

          <div>
            <label
              htmlFor="news-category"
              className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
            >
              Category
            </label>
            <select
              id="news-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as NewsCategory | "")}
              className="rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="">All categories</option>
              {NEWS_CATEGORIES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setCategory("");
              }}
              className="rounded-control border border-line px-3 py-2 text-sm text-ink-soft transition-colors hover:bg-surface-sunken"
            >
              Clear
            </button>
          )}
        </div>

        <p className="mb-3 text-xs text-ink-muted" aria-live="polite">
          {loading
            ? "Loading…"
            : `${total} article${total === 1 ? "" : "s"}${hasFilters ? " matching your filters" : ""}`}
        </p>

        {error && (
          <div className="mb-4">
            <ErrorState message={error} onRetry={() => void load()} />
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-16 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={hasFilters ? "No articles match those filters" : "No articles collected yet"}
            body={
              hasFilters
                ? "Try a broader search term, or clear the category filter."
                : "Use “Collect news now” on the dashboard to fetch the configured feeds."
            }
          />
        ) : (
          <Panel className="overflow-hidden">
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line bg-surface-sunken/60 text-left">
                  <th className="px-4 py-2.5 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                    Article
                  </th>
                  <th className="px-4 py-2.5 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                    Category
                  </th>
                  <th className="px-4 py-2.5 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                    Relevance
                  </th>
                  <th className="px-4 py-2.5 text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                    Verified
                  </th>
                  <th className="px-4 py-2.5 text-right text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                    Published
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-line last:border-0 align-top">
                    <td className="max-w-md px-4 py-3">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-ink underline-offset-4 hover:underline"
                      >
                        {item.title}
                      </a>
                      <p className="mt-1 text-xs text-ink-muted">
                        {item.publisher} ·{" "}
                        {NEWS_CREDIBILITY_LABELS[item.credibility]}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-soft">
                      {NEWS_CATEGORY_LABELS[item.category]}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Pill tone={relevanceTone(item.relevanceScore)}>
                        {item.relevanceScore}
                      </Pill>
                    </td>
                    <td className="px-4 py-3">
                      <Pill tone={ACCESS_TONE[item.accessibilityStatus]}>
                        {ACCESSIBILITY_STATUS_LABELS[item.accessibilityStatus]}
                      </Pill>
                    </td>
                    <td className="px-4 py-3 text-right text-xs whitespace-nowrap text-ink-muted">
                      {formatDate(item.publishedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Mobile: the same data as stacked records, not a squeezed table. */}
            <ul className="divide-y divide-line md:hidden">
              {items.map((item) => (
                <li key={item.id} className="px-4 py-3.5">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-ink underline-offset-4 hover:underline"
                  >
                    {item.title}
                  </a>
                  <p className="mt-1 text-xs text-ink-muted">
                    {item.publisher} · {formatDate(item.publishedAt)}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Pill tone="neutral">{NEWS_CATEGORY_LABELS[item.category]}</Pill>
                    <Pill tone={relevanceTone(item.relevanceScore)}>
                      relevance {item.relevanceScore}
                    </Pill>
                    <Pill tone={ACCESS_TONE[item.accessibilityStatus]}>
                      {ACCESSIBILITY_STATUS_LABELS[item.accessibilityStatus]}
                    </Pill>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}
