import Link from "next/link";
import {
  getContentDetail,
  latestAiValidation,
  listContent,
  listReviews,
} from "@/lib/repo";
import { CONTENT_OBJECTIVE_LABELS, type ContentStatus } from "@/lib/types";
import { EmptyState, Panel, Pill, formatDate } from "@/components/ui";
import { ReviewEditor } from "@/components/review-editor";

export const dynamic = "force-dynamic";

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;

  if (!id) {
    const { items } = listContent({ limit: 40 });
    const pending = items.filter(
      (item) => item.status === "draft" || item.status === "needs-review",
    );

    return (
      <div className="pb-16">
        <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
          <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
            Content review
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
            Nothing is published automatically. Pick a piece to inspect its editorial score,
            factual warnings, and source attribution.
          </p>
        </header>

        <div className="px-6 pt-8 md:px-10">
          {pending.length === 0 ? (
            <EmptyState
              title="Nothing waiting for review"
              body="Generated content appears here. If you have not generated anything yet, start in the studio."
              action={
                <Link
                  href="/studio"
                  className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                >
                  Open content studio
                </Link>
              }
            />
          ) : (
            <Panel className="overflow-hidden">
              <ul className="divide-y divide-line">
                {pending.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/review?id=${item.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-surface-sunken"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{item.contentTitle}</p>
                        <p className="mt-1 text-xs text-ink-muted">
                          {CONTENT_OBJECTIVE_LABELS[item.objective]} · {item.newsPublisher} ·{" "}
                          {formatDate(item.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {item.overallScore !== null && (
                          <span className="tnum text-sm font-semibold text-ink">
                            {item.overallScore}
                          </span>
                        )}
                        <Pill tone={item.blockingIssues ? "danger" : "neutral"}>
                          {item.blockingIssues ? "blocked" : item.status}
                        </Pill>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    );
  }

  const content = getContentDetail(id);

  if (!content) {
    return (
      <div className="pb-16">
        <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
          <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
            Content not found
          </h1>
        </header>
        <div className="px-6 pt-8 md:px-10">
          <EmptyState
            title="That content no longer exists"
            body="It may have been deleted from the library."
            action={
              <Link
                href="/library"
                className="rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken"
              >
                Open library
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <ReviewEditor
      content={content}
      validation={latestAiValidation(id)}
      reviews={listReviews(id)}
      status={content.status as ContentStatus}
    />
  );
}
