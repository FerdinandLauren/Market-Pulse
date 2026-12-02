"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_OBJECTIVE_LABELS,
  CONTENT_STATUSES,
  type ContentStatus,
} from "@/lib/types";
import {
  EmptyState,
  ErrorState,
  Panel,
  Pill,
  Skeleton,
  formatDate,
} from "@/components/ui";
import { ConfirmDialog } from "@/components/confirm-dialog";

interface ContentListItem {
  id: string;
  contentTitle: string;
  hook: string;
  status: ContentStatus;
  objective: keyof typeof CONTENT_OBJECTIVE_LABELS;
  format: keyof typeof CONTENT_FORMAT_LABELS;
  newsTitle: string;
  newsPublisher: string;
  overallScore: number | null;
  blockingIssues: boolean;
  createdAt: string;
}

interface ListResponse {
  items: ContentListItem[];
  total: number;
  counts: Record<ContentStatus, number>;
}

const STATUS_TONE = {
  draft: "neutral",
  "needs-review": "warn",
  approved: "ok",
  rejected: "danger",
} as const;

export function LibraryExplorer({
  initialItems,
  initialTotal,
  initialCounts,
}: {
  initialItems: ContentListItem[];
  initialTotal: number;
  initialCounts: Record<ContentStatus, number>;
}) {
  const [items, setItems] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [counts, setCounts] = useState(initialCounts);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ContentStatus | "">("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ContentListItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const firstRender = useRef(true);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/content?${params.toString()}`, { signal });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(body?.error?.message ?? `Request failed with HTTP ${response.status}`);
        }
        const payload = (await response.json()) as ListResponse;
        setItems(payload.items);
        setTotal(payload.total);
        setCounts(payload.counts);
      } catch (cause) {
        if (cause instanceof Error && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Could not load the library");
      } finally {
        setLoading(false);
      }
    },
    [query, status],
  );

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

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleteError(null);

    try {
      const response = await fetch(`/api/content/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? `Delete failed with HTTP ${response.status}`);
      }
      setPendingDelete(null);
      await load();
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : "Could not delete");
    }
  }

  const hasFilters = query.trim().length > 0 || status !== "";

  return (
    <div className="pb-16">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
          Content library
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Every generated package, with its editorial score and review state. Nothing here
          has been published.
        </p>
      </header>

      <div className="px-6 md:px-10">
        <div className="flex flex-wrap items-end gap-3 py-6">
          <div className="min-w-0 flex-1">
            <label
              htmlFor="library-search"
              className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
            >
              Search
            </label>
            <input
              id="library-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Title, hook, or caption"
              className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
            />
          </div>

          <div>
            <label
              htmlFor="library-status"
              className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
            >
              Status
            </label>
            <select
              id="library-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as ContentStatus | "")}
              className="rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="">All statuses</option>
              {CONTENT_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {value} ({counts[value]})
                </option>
              ))}
            </select>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setStatus("");
              }}
              className="rounded-control border border-line px-3 py-2 text-sm text-ink-soft transition-colors hover:bg-surface-sunken"
            >
              Clear
            </button>
          )}
        </div>

        <p className="mb-3 text-xs text-ink-muted" aria-live="polite">
          {loading ? "Loading…" : `${total} item${total === 1 ? "" : "s"}`}
        </p>

        {error && (
          <div className="mb-4">
            <ErrorState message={error} onRetry={() => void load()} />
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={hasFilters ? "Nothing matches those filters" : "The library is empty"}
            body={
              hasFilters
                ? "Try a different search term or status."
                : "Generated packages are saved here automatically, along with their validation result."
            }
            action={
              !hasFilters ? (
                <Link
                  href="/studio"
                  className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                >
                  Open content studio
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Panel className="overflow-hidden">
            <ul className="divide-y divide-line">
              {items.map((item) => (
                <li key={item.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/review?id=${item.id}`}
                        className="text-sm font-medium text-ink underline-offset-4 hover:underline"
                      >
                        {item.contentTitle}
                      </Link>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-muted">
                        {item.hook}
                      </p>
                      <p className="mt-1.5 text-[11px] text-ink-faint">
                        {CONTENT_OBJECTIVE_LABELS[item.objective]} ·{" "}
                        {CONTENT_FORMAT_LABELS[item.format]} · {item.newsPublisher} ·{" "}
                        {formatDate(item.createdAt)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {item.overallScore !== null && (
                        <span className="tnum text-sm font-semibold text-ink">
                          {item.overallScore}
                        </span>
                      )}
                      <Pill tone={STATUS_TONE[item.status]}>
                        {item.blockingIssues ? "blocked" : item.status}
                      </Pill>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(item)}
                        className="rounded-control border border-line px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-danger hover:text-danger"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this content?"
        body={
          pendingDelete
            ? `“${pendingDelete.contentTitle}” and its review history will be removed permanently. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete permanently"
        busy={false}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
