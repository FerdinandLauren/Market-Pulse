"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface CollectResponse {
  ok: true;
  stats: {
    fetched: number;
    afterDedupe: number;
    duplicatesRemoved: number;
    inserted: number;
    updated: number;
  };
  reports: Array<{
    publisher: string;
    status: "ok" | "error" | "empty";
    itemCount: number;
    error: string | null;
  }>;
  durationMs: number;
  note?: string;
}

interface ApiFailure {
  error: { code: string; message: string };
}

export function CollectButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CollectResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch("/api/news/collect", { method: "POST" });
      const payload = (await response.json()) as CollectResponse | ApiFailure;

      if (!response.ok || "error" in payload) {
        setError(
          "error" in payload
            ? payload.error.message
            : `Collection failed with HTTP ${response.status}`,
        );
        return;
      }

      setResult(payload);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  const failedFeeds = result?.reports.filter((report) => report.status === "error") ?? [];

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Collecting…" : "Collect news now"}
      </button>

      <div aria-live="polite" className="max-w-md text-right">
        {busy && <p className="text-xs text-ink-muted">Fetching configured feeds…</p>}

        {error && (
          <p role="alert" className="text-xs leading-relaxed text-danger">
            {error}
          </p>
        )}

        {result && (
          <div className="text-xs leading-relaxed text-ink-muted">
            <p className="text-ink-soft">
              <span className="tnum font-medium text-ink">{result.stats.fetched}</span> fetched ·{" "}
              <span className="tnum font-medium text-ink">{result.stats.afterDedupe}</span> after
              dedupe · <span className="tnum font-medium text-ink">{result.stats.inserted}</span>{" "}
              new · <span className="tnum font-medium text-ink">{result.stats.updated}</span>{" "}
              updated · {(result.durationMs / 1000).toFixed(1)}s
            </p>
            {result.stats.duplicatesRemoved > 0 && (
              <p>{result.stats.duplicatesRemoved} duplicate(s) removed</p>
            )}
            {result.note && <p>{result.note}</p>}
            {failedFeeds.length > 0 && (
              <p className="text-warn">
                {failedFeeds.length} feed(s) failed:{" "}
                {failedFeeds.map((feed) => feed.publisher).join(", ")}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
