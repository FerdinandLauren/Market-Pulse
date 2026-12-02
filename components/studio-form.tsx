"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import {
  CONTENT_FORMATS,
  CONTENT_FORMAT_LABELS,
  CONTENT_OBJECTIVES,
  CONTENT_OBJECTIVE_LABELS,
  CONTENT_TONES,
  CONTENT_TONE_LABELS,
  NEWS_CATEGORY_LABELS,
  type ContentFormat,
  type ContentObjective,
  type ContentTone,
  type NewsItem,
} from "@/lib/types";
import { EmptyState, ErrorState, Panel, Pill, formatDate } from "@/components/ui";

interface GenerateResponse {
  ok: true;
  runId: string;
  contentId: string | null;
  newsItemId: string | null;
  usedLocalPipeline: boolean;
  durationMs: number;
  validation: {
    overallScore: number;
    approvalRecommendation: string;
    blockingIssues: boolean;
  } | null;
}

interface ApiFailure {
  error: { code: string; message: string; details?: Array<{ path: string; message: string }> };
}

type Phase = "idle" | "working" | "done" | "failed";

const STAGES = [
  "Collecting feeds",
  "Filtering and deduplicating",
  "Analysing market insight",
  "Generating Instagram content",
  "Validating factual grounding",
];

export function StudioForm({
  articles,
  defaults,
}: {
  articles: NewsItem[];
  defaults: {
    objective: ContentObjective;
    format: ContentFormat;
    tone: ContentTone;
    freshnessWindowDays: number;
  };
}) {
  const router = useRouter();

  const [selectedId, setSelectedId] = useState(articles[0]?.id ?? "");
  const [objective, setObjective] = useState<ContentObjective>(defaults.objective);
  const [format, setFormat] = useState<ContentFormat>(defaults.format);
  const [tone, setTone] = useState<ContentTone>(defaults.tone);

  const [phase, setPhase] = useState<Phase>("idle");
  const [stageIndex, setStageIndex] = useState(0);
  const [result, setResult] = useState<GenerateResponse | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const selected = articles.find((article) => article.id === selectedId) ?? null;

  async function generate() {
    setPhase("working");
    setStageIndex(0);
    setError(null);
    setResult(null);

    // The pipeline stages are sequential but the server reports only at the end, so the
    // indicator advances on a timer and is labelled as an estimate rather than a status.
    const ticker = setInterval(() => {
      setStageIndex((current) => Math.min(current + 1, STAGES.length - 1));
    }, 4000);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(selectedId ? { newsItemId: selectedId } : {}),
          objective,
          format,
          tone,
        }),
      });

      const payload = (await response.json()) as GenerateResponse | ApiFailure;

      if (!response.ok || "error" in payload) {
        const failure = "error" in payload ? payload.error : null;
        setError({
          message: failure?.message ?? `Generation failed with HTTP ${response.status}`,
          code: failure?.code,
        });
        setPhase("failed");
        return;
      }

      setResult(payload);
      setPhase("done");
      router.refresh();

      if (payload.contentId) {
        router.push(`/review?id=${payload.contentId}`);
      }
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : "Could not reach the server" });
      setPhase("failed");
    } finally {
      clearInterval(ticker);
    }
  }

  if (articles.length === 0) {
    return (
      <div className="pb-16">
        <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
          <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
            Content studio
          </h1>
        </header>
        <div className="px-6 pt-8 md:px-10">
          <EmptyState
            title="No articles to work from"
            body="The studio needs at least one relevant article. Collect news from the dashboard first — or raise the relevance threshold in Settings if everything is being filtered out."
            action={
              <Link
                href="/"
                className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
              >
                Go to dashboard
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const busy = phase === "working";

  return (
    <div className="pb-16">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
          Content studio
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Choose one article and a direction. The pipeline analyses the story, writes the
          package, and scores it before you see it.
        </p>
      </header>

      <div className="grid gap-8 px-6 py-8 md:px-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-7">
          <div>
            <label
              htmlFor="article"
              className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
            >
              Article
            </label>
            <select
              id="article"
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={busy}
              className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
            >
              <option value="">Let the pipeline choose the strongest story</option>
              {articles.map((article) => (
                <option key={article.id} value={article.id}>
                  [{article.relevanceScore}] {article.title.slice(0, 90)} — {article.publisher}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-ink-muted">
              Leaving this on “let the pipeline choose” ranks by relevance, then recency.
            </p>
          </div>

          {selected && (
            <Panel className="p-5">
              <p className="text-sm leading-snug font-medium text-ink">{selected.title}</p>
              <p className="mt-1.5 text-xs text-ink-muted">
                {selected.publisher} · {formatDate(selected.publishedAt)} ·{" "}
                {NEWS_CATEGORY_LABELS[selected.category]}
              </p>
              {selected.description && (
                <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-ink-soft">
                  {selected.description}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Pill tone="accent">relevance {selected.relevanceScore}</Pill>
                <Pill tone={selected.accessibilityStatus === "full" ? "ok" : "warn"}>
                  {selected.accessibilityStatus === "full"
                    ? "Full text available"
                    : "Headline metadata only"}
                </Pill>
              </div>
              {selected.accessibilityStatus !== "full" && (
                <p className="mt-3 text-xs leading-relaxed text-warn">
                  Only the headline and feed summary are available for this item. The
                  analysis is scoped to what the metadata states, and the validator is told
                  to treat it that way.
                </p>
              )}
            </Panel>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Objective" htmlFor="objective">
              <select
                id="objective"
                value={objective}
                onChange={(event) => setObjective(event.target.value as ContentObjective)}
                disabled={busy}
                className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
              >
                {CONTENT_OBJECTIVES.map((value) => (
                  <option key={value} value={value}>
                    {CONTENT_OBJECTIVE_LABELS[value]}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Format" htmlFor="format">
              <select
                id="format"
                value={format}
                onChange={(event) => setFormat(event.target.value as ContentFormat)}
                disabled={busy}
                className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
              >
                {CONTENT_FORMATS.map((value) => (
                  <option key={value} value={value}>
                    {CONTENT_FORMAT_LABELS[value]}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Tone" htmlFor="tone">
              <select
                id="tone"
                value={tone}
                onChange={(event) => setTone(event.target.value as ContentTone)}
                disabled={busy}
                className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink disabled:opacity-60"
              >
                {CONTENT_TONES.map((value) => (
                  <option key={value} value={value}>
                    {CONTENT_TONE_LABELS[value]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={generate}
              disabled={busy}
              className="rounded-control bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Generating…" : "Generate content package"}
            </button>
            <span className="text-xs text-ink-muted">
              Freshness window {defaults.freshnessWindowDays} days
            </span>
          </div>

          {error && (
            <ErrorState
              title={
                error.code === "LLM_NOT_CONFIGURED"
                  ? "AI provider not configured"
                  : error.code === "N8N_TIMEOUT"
                    ? "The workflow timed out"
                    : "Generation failed"
              }
              message={error.message}
            />
          )}
        </div>

        <aside aria-live="polite">
          <Panel className="p-5">
            <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
              Generation status
            </h2>

            {phase === "idle" && (
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Nothing running. The pipeline takes roughly 30–90 seconds because it calls
                the model twice.
              </p>
            )}

            {phase === "working" && (
              <div className="mt-3">
                <p className="text-xs text-ink-muted">
                  Estimated progress — the server reports the real result when it finishes.
                </p>
                <ol className="mt-3 space-y-2">
                  {STAGES.map((stage, index) => {
                    const state =
                      index < stageIndex ? "done" : index === stageIndex ? "active" : "pending";
                    return (
                      <li key={stage} className="flex items-start gap-2.5 text-sm">
                        <span
                          aria-hidden="true"
                          className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                            state === "done"
                              ? "bg-ok"
                              : state === "active"
                                ? "bg-accent"
                                : "bg-line-strong"
                          }`}
                        />
                        <span
                          className={
                            state === "pending" ? "text-ink-faint" : "text-ink-soft"
                          }
                        >
                          {stage}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {phase === "done" && result && (
              <div className="mt-2 space-y-2 text-sm">
                <p className="text-ink-soft">
                  Generated in {(result.durationMs / 1000).toFixed(1)}s.
                </p>
                {result.validation && (
                  <>
                    <p className="text-ink-soft">
                      Editorial score{" "}
                      <span className="tnum font-semibold text-ink">
                        {result.validation.overallScore}
                      </span>
                    </p>
                    <Pill
                      tone={
                        result.validation.blockingIssues
                          ? "danger"
                          : result.validation.approvalRecommendation === "approve"
                            ? "ok"
                            : "warn"
                      }
                    >
                      {result.validation.blockingIssues
                        ? "blocked by factual issues"
                        : result.validation.approvalRecommendation}
                    </Pill>
                  </>
                )}
                <p className="text-xs text-ink-muted">
                  Served by {result.usedLocalPipeline ? "the local pipeline" : "n8n MP-02"}.
                </p>
                {result.contentId && (
                  <a
                    href={`/review?id=${result.contentId}`}
                    className="mt-1 inline-block text-sm font-medium text-accent underline underline-offset-4"
                  >
                    Open in review →
                  </a>
                )}
              </div>
            )}

            {phase === "failed" && (
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                The run failed. The error above names the cause; the dashboard records the
                attempt with its error code.
              </p>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
      >
        {label}
      </label>
      {children}
    </div>
  );
}
