"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_OBJECTIVE_LABELS,
  CONTENT_TONE_LABELS,
  VALIDATION_CHECK_LABELS,
  VALIDATION_CHECK_KEYS,
  formatHashtags,
  type ContentStatus,
  type ContentValidation,
  type GeneratedContentBody,
  type GenerationInputs,
  type MarketInsight,
  type NewsItem,
  type ReviewDecision,
  type Reviewer,
} from "@/lib/types";
import { Panel, Pill, ScoreBar, formatDate } from "@/components/ui";

interface ContentDetail {
  id: string;
  newsItemId: string;
  newsItem: NewsItem;
  runId: string | null;
  inputs: GenerationInputs;
  body: GeneratedContentBody;
  insight: MarketInsight;
  status: ContentStatus;
  llmModel: string;
  createdAt: string;
  updatedAt: string;
}

interface ReviewRow {
  id: string;
  reviewer: Reviewer;
  decision: ReviewDecision | null;
  reviewerNote: string | null;
  overallScore: number | null;
  createdAt: string;
}

type EditableField = "hook" | "caption" | "cta" | "contentTitle" | "angle" | "audienceInsight";

const EDITABLE: Array<{ key: EditableField; label: string; rows: number }> = [
  { key: "contentTitle", label: "Internal title", rows: 1 },
  { key: "hook", label: "Hook", rows: 2 },
  { key: "caption", label: "Caption", rows: 10 },
  { key: "cta", label: "Call to action", rows: 2 },
];

export function ReviewEditor({
  content,
  validation,
  reviews,
  status,
}: {
  content: ContentDetail;
  validation: ContentValidation | null;
  reviews: ReviewRow[];
  status: ContentStatus;
}) {
  const router = useRouter();

  const [draft, setDraft] = useState<Record<EditableField, string>>({
    contentTitle: content.body.contentTitle,
    hook: content.body.hook,
    caption: content.body.caption,
    cta: content.body.cta,
    angle: content.body.angle,
    audienceInsight: content.body.audienceInsight,
  });
  const [carousel, setCarousel] = useState(content.body.carousel);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const [deciding, setDeciding] = useState<ReviewDecision | null>(null);
  const [decisionError, setDecisionError] = useState<{ message: string; code?: string } | null>(
    null,
  );
  const [note, setNote] = useState("");

  const dirty =
    draft.hook !== content.body.hook ||
    draft.caption !== content.body.caption ||
    draft.cta !== content.body.cta ||
    draft.contentTitle !== content.body.contentTitle ||
    JSON.stringify(carousel) !== JSON.stringify(content.body.carousel);

  const blocked = validation?.blockingIssues === true;

  async function save() {
    setSaving(true);
    setSaveState("idle");
    setSaveError(null);

    try {
      const response = await fetch(`/api/content/${content.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentTitle: draft.contentTitle,
          hook: draft.hook,
          caption: draft.caption,
          cta: draft.cta,
          carousel,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? `Save failed with HTTP ${response.status}`);
      }

      setSaveState("saved");
      router.refresh();
    } catch (cause) {
      setSaveState("error");
      setSaveError(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function decide(decision: ReviewDecision) {
    setDeciding(decision);
    setDecisionError(null);

    try {
      const response = await fetch(`/api/content/${content.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, ...(note.trim() ? { note: note.trim() } : {}) }),
      });

      const payload = (await response.json()) as
        | { ok: true }
        | { error: { code: string; message: string } };

      if (!response.ok || "error" in payload) {
        setDecisionError(
          "error" in payload
            ? payload.error
            : { message: `Request failed with HTTP ${response.status}` },
        );
        return;
      }

      router.refresh();
    } catch (cause) {
      setDecisionError({
        message: cause instanceof Error ? cause.message : "Could not record the decision",
      });
    } finally {
      setDeciding(null);
    }
  }

  return (
    <div className="pb-20">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="font-serif text-[26px] leading-tight tracking-tight text-ink md:text-[30px]">
              {draft.contentTitle || "Untitled"}
            </h1>
            <p className="mt-2 text-sm text-ink-muted">
              {CONTENT_OBJECTIVE_LABELS[content.inputs.objective]} ·{" "}
              {CONTENT_FORMAT_LABELS[content.inputs.format]} ·{" "}
              {CONTENT_TONE_LABELS[content.inputs.tone]} · generated {formatDate(content.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill
              tone={
                status === "approved"
                  ? "ok"
                  : status === "rejected"
                    ? "danger"
                    : blocked
                      ? "danger"
                      : "warn"
              }
            >
              {status}
            </Pill>
            <Link
              href="/library"
              className="rounded-control border border-line px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:bg-surface-sunken"
            >
              Back to library
            </Link>
          </div>
        </div>
      </header>

      <div className="grid gap-8 px-6 py-8 md:px-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        {/* ------------------------------ Left: the post ------------------------------ */}
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Source
            </h2>
            <Panel className="p-4">
              <a
                href={content.newsItem.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-medium text-ink underline-offset-4 hover:underline"
              >
                {content.newsItem.title}
              </a>
              <p className="mt-1.5 text-xs text-ink-muted">
                {content.newsItem.publisher} · {formatDate(content.newsItem.publishedAt)} ·{" "}
                {content.newsItem.accessibilityStatus === "full"
                  ? "full text"
                  : "headline metadata only"}
              </p>
            </Panel>
          </section>

          <section>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
                Post copy
              </h2>
              <span className="text-xs text-ink-faint">Editable</span>
            </div>

            <div className="space-y-4">
              {EDITABLE.map((field) => (
                <div key={field.key}>
                  <label
                    htmlFor={`field-${field.key}`}
                    className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
                  >
                    {field.label}
                  </label>
                  <textarea
                    id={`field-${field.key}`}
                    rows={field.rows}
                    value={draft[field.key]}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                    className="w-full resize-y rounded-control border border-line-strong bg-surface px-3 py-2 text-sm leading-relaxed text-ink"
                  />
                </div>
              ))}
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Carousel
            </h2>
            <ol className="space-y-3">
              {carousel.map((slide, index) => (
                <li key={slide.index} className="rounded-card border border-line bg-surface p-4">
                  <div className="flex items-start gap-3">
                    <span className="tnum mt-0.5 text-xs font-semibold text-ink-faint">
                      {String(slide.index).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <input
                        aria-label={`Slide ${slide.index} heading`}
                        value={slide.heading}
                        onChange={(event) => {
                          const next = [...carousel];
                          next[index] = { ...slide, heading: event.target.value };
                          setCarousel(next);
                        }}
                        className="w-full rounded-control border border-transparent bg-transparent px-1.5 py-1 text-sm font-medium text-ink hover:border-line focus:border-line-strong"
                      />
                      <textarea
                        aria-label={`Slide ${slide.index} body`}
                        rows={2}
                        value={slide.body}
                        onChange={(event) => {
                          const next = [...carousel];
                          next[index] = { ...slide, body: event.target.value };
                          setCarousel(next);
                        }}
                        className="w-full resize-y rounded-control border border-transparent bg-transparent px-1.5 py-1 text-sm leading-relaxed text-ink-soft hover:border-line focus:border-line-strong"
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Hashtags
            </h2>
            <p className="rounded-card border border-line bg-surface-sunken/60 px-4 py-3 text-sm leading-relaxed break-words text-ink-soft">
              {formatHashtags(content.body.hashtags)}
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Market insight
            </h2>
            <Panel className="divide-y divide-line">
              <InsightRow
                label="Main development"
                value={content.insight.mainDevelopment}
                epistemic="mixed"
              />
              <InsightList
                label="Verified facts"
                values={content.insight.verifiedFacts}
                epistemic="verified"
              />
              <InsightList
                label="Audience implications"
                values={content.insight.audienceImplications}
                epistemic="interpretation"
              />
              <InsightList
                label="Practical questions"
                values={content.insight.practicalQuestions}
                epistemic="interpretation"
              />
              <InsightRow
                label="Recommended angle"
                value={content.insight.recommendedAngle}
                epistemic="interpretation"
              />
              <InsightList
                label="Limitations"
                values={content.insight.limitations}
                epistemic="interpretation"
              />
            </Panel>
          </section>
        </div>

        {/* ------------------------------ Right: the verdict ------------------------------ */}
        <aside className="space-y-6 xl:sticky xl:top-6 xl:self-start">
          <Panel className="p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
                Editorial quality
              </h2>
              {validation && (
                <span className="tnum text-xl font-semibold text-ink">
                  {validation.overallScore}
                </span>
              )}
            </div>

            {!validation ? (
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                No validation was recorded for this piece.
              </p>
            ) : (
              <>
                <p className="mt-1 text-xs text-ink-faint">
                  An editorial assessment, not a predicted engagement rate.
                </p>

                <div className="mt-4 space-y-3.5">
                  {VALIDATION_CHECK_KEYS.map((key) => (
                    <ScoreBar
                      key={key}
                      label={VALIDATION_CHECK_LABELS[key]}
                      score={validation.checks[key].score}
                      note={validation.checks[key].note || undefined}
                    />
                  ))}
                </div>

                <div className="mt-5 border-t border-line pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-ink-soft">Recommendation</span>
                    <Pill
                      tone={
                        validation.approvalRecommendation === "approve"
                          ? "ok"
                          : validation.approvalRecommendation === "reject"
                            ? "danger"
                            : "warn"
                      }
                    >
                      {validation.approvalRecommendation}
                    </Pill>
                  </div>
                  {validation.blockingIssues && (
                    <p className="mt-2 text-xs leading-relaxed text-danger">
                      Unresolved factual problems. Approval is refused by the server until
                      they are fixed.
                    </p>
                  )}
                </div>
              </>
            )}
          </Panel>

          {validation && validation.unsupportedClaims.length > 0 && (
            <Panel className="p-5">
              <h3 className="text-[13px] font-semibold tracking-wide text-danger uppercase">
                Unsupported claims
              </h3>
              <ul className="mt-2 space-y-2">
                {validation.unsupportedClaims.map((claim) => (
                  <li key={claim} className="text-sm leading-relaxed text-ink-soft">
                    {claim}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {validation && validation.warnings.length > 0 && (
            <Panel className="p-5">
              <h3 className="text-[13px] font-semibold tracking-wide text-warn uppercase">
                Warnings
              </h3>
              <ul className="mt-2 space-y-1.5">
                {validation.warnings.map((warning) => (
                  <li key={warning} className="text-sm leading-relaxed text-ink-soft">
                    {warning}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {validation && validation.suggestedCorrections.length > 0 && (
            <Panel className="p-5">
              <h3 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
                Suggested corrections
              </h3>
              <ul className="mt-2 space-y-1.5">
                {validation.suggestedCorrections.map((correction) => (
                  <li key={correction} className="text-sm leading-relaxed text-ink-soft">
                    {correction}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel className="p-5">
            <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
              Your decision
            </h2>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={save}
                disabled={saving || !dirty}
                className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving…" : dirty ? "Save edits" : "No changes"}
              </button>
              {saveState === "saved" && (
                <span className="text-xs text-ok" role="status">
                  Saved
                </span>
              )}
              {saveState === "error" && (
                <span className="text-xs text-danger" role="alert">
                  {saveError}
                </span>
              )}
            </div>

            <div className="mt-4">
              <label
                htmlFor="review-note"
                className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
              >
                Note (optional)
              </label>
              <textarea
                id="review-note"
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Why this decision"
                className="w-full resize-y rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => decide("approved")}
                disabled={deciding !== null || blocked}
                className="rounded-control bg-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deciding === "approved" ? "Approving…" : "Approve"}
              </button>
              <button
                type="button"
                onClick={() => decide("changes-requested")}
                disabled={deciding !== null}
                className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken disabled:opacity-50"
              >
                Request changes
              </button>
              <button
                type="button"
                onClick={() => decide("rejected")}
                disabled={deciding !== null}
                className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
              >
                Reject
              </button>
            </div>

            {blocked && (
              <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                Approval is disabled while factual issues remain. Edit the copy, then request
                changes to re-run review.
              </p>
            )}

            {decisionError && (
              <div role="alert" className="mt-3 rounded-control bg-danger-soft px-3 py-2">
                <p className="text-xs leading-relaxed text-danger">{decisionError.message}</p>
              </div>
            )}
          </Panel>

          <Panel className="p-5">
            <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
              Review history
            </h2>
            {reviews.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">No reviews recorded.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {reviews.map((review) => (
                  <li key={review.id} className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm text-ink-soft">
                        {review.reviewer === "ai" ? "AI validation" : "Human decision"}
                        {review.decision && (
                          <span className="text-ink-muted"> — {review.decision}</span>
                        )}
                      </p>
                      {review.reviewerNote && (
                        <p className="mt-0.5 text-xs text-ink-muted">{review.reviewerNote}</p>
                      )}
                      <p className="mt-0.5 text-[11px] text-ink-faint">
                        {formatDate(review.createdAt)}
                      </p>
                    </div>
                    {review.overallScore !== null && (
                      <span className="tnum text-sm font-medium text-ink">
                        {review.overallScore}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <p className="px-1 text-[11px] leading-relaxed text-ink-faint">
            Model: {content.llmModel}
            {content.runId && <> · run {content.runId.slice(0, 8)}</>}
          </p>
        </aside>
      </div>
    </div>
  );
}

const EPISTEMIC_TONE = {
  verified: { label: "verified fact", tone: "ok" as const },
  mixed: { label: "fact + framing", tone: "info" as const },
  interpretation: { label: "AI interpretation", tone: "neutral" as const },
};

function InsightRow({
  label,
  value,
  epistemic,
}: {
  label: string;
  value: string;
  epistemic: keyof typeof EPISTEMIC_TONE;
}) {
  const meta = EPISTEMIC_TONE[epistemic];
  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
          {label}
        </span>
        <Pill tone={meta.tone}>{meta.label}</Pill>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{value}</p>
    </div>
  );
}

function InsightList({
  label,
  values,
  epistemic,
}: {
  label: string;
  values: string[];
  epistemic: keyof typeof EPISTEMIC_TONE;
}) {
  const meta = EPISTEMIC_TONE[epistemic];
  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
          {label}
        </span>
        <Pill tone={meta.tone}>{meta.label}</Pill>
      </div>
      <ul className="mt-1.5 space-y-1">
        {values.map((value) => (
          <li key={value} className="text-sm leading-relaxed text-ink-soft">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}
